# Task store (SQLite)

状態: 実装済み・運用中（2026-11-29 に正本へ切り替え）。ファイルの置き場所は [data-directory.md](./data-directory.md)。方針の経緯は [../product/storage-direction.md](../product/storage-direction.md)。

タスクの正本をSQLiteで持つ。必要なときはJSONでエクスポートできる（JSONは普段の運用では使わない）。DBを開くのは起動中のサーバーだけで、WebビューもCLI（AI）もサーバーのAPIを通して読み書きする（API: [task-api.md](./task-api.md)、CLI: [task-cli.md](./task-cli.md)）。

## Files

すべて `data/` に置く。パスは `api/paths.py` で解決する。

| ファイル | 役割 |
| --- | --- |
| `data/tasks.db` | タスクの正本（SQLite）。Workspace、Project、Item、変更履歴。 |
| `data/current-context.json` | 選択中のContext（[current-context.md](./current-context.md)）。 |
| `data/current-context.md` | Contextスナップショット。今と同じ。 |
| `data/context-history.jsonl` | Context選択の履歴。今と同じ。 |

Contextをデータベースに入れないのは、Context選択は頻繁に変わるため。同じ版番号で管理すると、選択を変えるたびに版番号が進み、タスク編集が無関係な理由で衝突する。また、AIが `current-context.md` をそのまま読める今の形を保つ。

## SQLite settings

- 標準ライブラリの `sqlite3` を使う。追加の依存は入れない。
- **DBを開くのはサーバーのプロセスだけ**にする。CLIもDBを直接開かず、APIを使う。WindowsホストのフォルダをDockerで共有した場所（`data/`）では、プロセス間のファイルロックが信頼できないためである。プロセスが1つなら、プロセス間のロックは発生しない。
- `journal_mode` は既定の `DELETE` のまま使い、WALにしない。WALは共有メモリのファイルを使うので、共有フォルダでは動かないことがある。
- `PRAGMA foreign_keys = ON` を接続のたびに設定する。
- サーバー内では書き込みを1つずつ処理する（スレッドロック）。

確認が必要なリスク: 上の設定でも、Windowsホストと共有したフォルダでSQLiteが正しく動くかは、実装時に実環境で確認する。問題が出た場合は、DBをDockerの名前付きボリューム（Linux側のファイルシステム）に置く構成に切り替える。その場合、ホストからDBファイルは直接見えなくなるので、中身の確認やバックアップはCLIの `export` で行う。

## Schema

形式のバージョンは `PRAGMA user_version` で持つ。読み込み時に古ければ、順番に移行する。

```sql
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,   -- 'revision', 'updated_at'
  value TEXT NOT NULL
);

CREATE TABLE workspaces (
  id       TEXT PRIMARY KEY,
  label    TEXT NOT NULL,
  note     TEXT,
  position INTEGER NOT NULL
);

CREATE TABLE projects (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  title        TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('active','waiting','blocked','mostly-done','closed','not-started','recurring','low-priority')),
  owner        TEXT,
  created      TEXT,           -- YYYY-MM-DD or NULL
  updated      TEXT,
  closed       TEXT,
  keywords     TEXT NOT NULL DEFAULT '[]',   -- JSON array of strings
  links        TEXT NOT NULL DEFAULT '[]',   -- JSON array of {title, url}
  period       TEXT,                         -- e.g. '2026h2', or NULL
  position     INTEGER NOT NULL
);

CREATE TABLE items (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  parent_id  TEXT REFERENCES items(id),       -- NULL = directly under the project
  kind       TEXT NOT NULL CHECK (kind IN ('task','schedule','note','link','decision','completion')),
  status     TEXT NOT NULL,
  title      TEXT NOT NULL,
  priority   TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high','normal','low')),
  owner      TEXT,
  assignee   TEXT,
  created    TEXT,
  updated    TEXT,
  start      TEXT,
  due        TEXT,
  completed  TEXT,
  recurrence TEXT,
  blocked_by TEXT,
  source     TEXT,
  tags       TEXT NOT NULL DEFAULT '[]',      -- JSON array of strings
  position   INTEGER NOT NULL                 -- order among siblings
);

CREATE TABLE history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  revision   INTEGER NOT NULL,
  changed_at TEXT NOT NULL,                   -- ISO 8601, Asia/Tokyo
  source     TEXT NOT NULL,                   -- 'web', 'cli', 'import'
  operations TEXT NOT NULL                    -- JSON array of the applied operations
);
```

### Fields

- 値の一覧（`status`、`kind` など）は今の [metadata-design.md](./metadata-design.md) を引き継ぐ。
- TaskもNoteも1つの `items` テーブルに入れ、`kind` で区別する。今の Action Items と Reference Items を1つにまとめ、`parent` と `related_item` も `parent_id` に統一する。
- `kind` が `task` / `schedule` のときの `status`: `open`（未着手）、`doing`（着手中）、`waiting`、`blocked`、`delegated`、`verify`、`done`、`closed`。参照情報（`note`、`link`、`decision`、`completion`）のとき: `context`、`waiting`、`delegated`、`verify`、`closed`。
- `id` は全Item・全Projectを通して一意で、`^[a-z0-9][a-z0-9-]*$`。作った後は変えない。
- `title` はMarkdownのインラインリンク `[text](url)` を書いてよく、UIはクリック可能に表示する。
- 日付は `YYYY-MM-DD`。分からない値は `NULL`（今の `unknown` に当たる）。
- 今の `action_required` は持たない。`kind` が `task` / `schedule` で、`status` が `done` / `closed` 以外なら「行動が必要」と導出する。同じ事実を2か所に持つと食い違うためである。
- 今のMarkdownでチェックボックスの下にあった補足の行（詳細、リンク）は、そのチェックボックスを `parent_id` にした `note` / `link` のItemになる。
- `revision` は `meta` テーブルに持つ、DB全体で1つの版番号。更新が成功するたびに1増える。

## Invariants

外部キーと `CHECK` で守れるものはDBに任せ、それ以外は保存前に共通の更新処理で検証する。1つでも破れていたらトランザクションを取り消す。

- WorkspaceとProjectとItemの `id` が、種類をまたいでも重複していない。
- Itemの `parent_id` が `NULL` か、同じProjectのItemである。
- 親をたどっても自分に戻らない（循環しない）。
- `status` が `kind` に合った値である。
- 日付が `YYYY-MM-DD` か `NULL` である。
- `task` / `schedule` が `done` / `closed` 以外の状態なら `completed` は `NULL`。`done` / `closed` で `completed` が `NULL` なのは「完了日が分からない」ことを表す（Markdownから取り込んだ過去の完了タスク）。新しく完了にした場合は必ず操作日が入る。

## Update rules

更新の規則はサーバー内の共通の更新処理（`api/store.py`）だけに実装し、WebビューとCLIのどちらから更新しても同じ結果にする。日付は操作した日（Asia/Tokyo）。

- **作成**: `created` と `updated` を操作日にする。`source` に作成元を入れる。
- **変更**: `updated` を操作日にする。
- **完了**: `status` を `done`、`completed` と `updated` を操作日、`blocked_by` を `NULL` にする。
- **再開**: `status` を `open`、`completed` を `NULL`、`updated` を操作日にする。
- **子の追加**: 親子関係は明示的に指定したときだけ作る。タイトルが似ているだけで既存Itemの子にしない（[append-routing.md](./append-routing.md)）。
- **削除**: 子を持つItemは削除できない。先に子を移動するか削除する。
- **移動**: 別Projectへ移す場合、子も一緒に移る。親を変える場合、循環しないことを確認する。
- **Projectのクローズ**: 自動では閉じない（今の `metadata-design.md` にある「行動が必要なItemが無くなったら `closed` にする」規則は引き継がない）。Projectの `status` を `closed` にしたときに `closed` を操作日にし、`closed` 以外に戻したときに `closed` を `NULL` にする。

## Recurrence

繰り返しタスク（Todoist の繰り返し、Linear・Jira の繰り返し課題に当たる）。`recurrence` に規則を入れたタスク・予定を「完了」（`done`）にすると、次の回を新しいItemとして作る。完了したほうはその回の記録として残すので、AIも前回いつ済ませたかを読める。規則と計算は `api/recurrence.py`。

| 規則 | 意味 |
| --- | --- |
| `daily` | 毎日 |
| `every:N` | N日ごと（1〜365） |
| `weekly:mon,thu` | 毎週その曜日（`mon` `tue` `wed` `thu` `fri` `sat` `sun`。保存するときは月曜から順に並べ直す） |
| `monthly:D` | 毎月D日（1〜31。その月に無い日は月末） |

- これ以外の値は拒否する（自然文は解釈しない）。空や `none` で外す。
- 次の回を作るのは、`complete_item` と、`update_item` で状態を `done` にしたとき（看板の移動・編集画面を含む）。すでに完了・クローズだったものを `done` にしたときと、`closed`（やめた）にしたときは作らない。
- 次の回の期限: 今の期限（なければ今日）から数えて、規則に合う日のうち今日より後の最初の日。期限切れのまま完了しても、作られる次の回が最初から期限切れにはならない。
- 次の回は同じProject・同じ親の下で、完了したタスクのすぐ後ろに置く。タイトル・種類・優先度・担当・ラベル・繰り返しを引き継ぎ、状態は `open`。開始日があれば期限との差を保って動かす。タイトルが今の期限の日付（`YYYY/MM/DD`）で始まっていれば、その部分を新しい期限の日付に置き換える。
- 作ったItemのIDは結果の `created` に入る。画面の「元に戻す」は、完了を戻すと同時にこのItemを消す。CLIの `reopen` は次の回を消さない（必要なら `delete` する）。

## Writing

1. サーバー内のロックを取る。
2. `BEGIN IMMEDIATE` でトランザクションを始める。
3. `meta.revision` が依頼元の版番号と一致するか確認する。違えば取り消して衝突として返す。
4. 操作を順に適用し、不変条件を検証する。
5. `meta.revision` を1増やし、`meta.updated_at` を更新する。
6. `history` に1行追加する。
7. `COMMIT` する。

## JSON export

必要なときだけ、タスク全体をJSONで書き出せる。更新のたびに自動で書き出すことはしない。

- CLI: `export [--output PATH]`（[task-cli.md](./task-cli.md)）。省略時は標準出力。
- API: `GET /api/tasks`（[task-api.md](./task-api.md)）。CLIの `export` もこれを使う。

形式:

```json
{
  "schemaVersion": 1,
  "revision": 42,
  "updatedAt": "2026-11-29T10:00:00+09:00",
  "workspaces": [{ "id": "infra", "label": "infra", "note": "infrastructure work" }],
  "projects": [
    {
      "id": "switch-replacement", "workspace": "infra", "title": "Network switch replacement",
      "status": "active", "owner": null, "created": null, "updated": "2026-11-29", "closed": null,
      "keywords": ["switch", "cutover"], "period": "2026h2",
      "links": [{ "title": "Replacement plan", "url": "https://example.com/switch-plan" }]
    }
  ],
  "items": [
    {
      "id": "switch-install", "project": "switch-replacement", "parent": null,
      "kind": "task", "status": "open", "title": "Install switches on site",
      "priority": "normal", "owner": null, "assignee": null,
      "created": "2026-11-01", "updated": "2026-11-29", "start": null, "due": "2026-12-10",
      "completed": null, "recurrence": null, "blockedBy": null, "source": "web", "tags": ["install"]
    }
  ]
}
```

- 配列の順番は表示順（`position`）。
- `schemaVersion` は DB の `user_version` と同じ値。
- 書き出したJSONからDBを作り直す取り込み（復元）は、必要になったら追加する。

## Reading

- WebビューとCLIはAPIから読む。
- AIはDBを直接開かない。中身をまとめて確認したいときはCLIの `export` を使う。
- `data/tasks.db` を直接書き換えてはいけない。
- 書き出したJSONを編集しても、正本には反映されない。

## Migration from Markdown

`python3 -m api.import_markdown` で `data/2026h2.md` と `data/2026h2.meta.md` からタスク全体を組み立て、サーバーの `POST /api/tasks/import`（[task-api.md](./task-api.md)）で空のDBに読み込む。スクリプト自身はDBを開かない。

```sh
# 確認だけ（何も取り込まない）
docker compose exec api python3 -m api.import_markdown --dry-run
# 取り込み
docker compose exec api python3 -m api.import_markdown
```

取り込む前に、今の画面との一致を確認する（下記）。一致しなければ何も取り込まない。取り込んだ後も、DBから読み直して同じ確認をする。

- 構造（Workspace、Project、Itemの親子関係、表示順）は今のパーサー（`api/model.py`）の結果から作る。
- 状態、日付、担当などは `.meta.md` の表から補う。`unknown` は `NULL` にする。
- 期はProjectの `period` に入れる。値はファイル名の最初のドットまで（`2026h2.md` も `2026h2.example.md` も `2026h2`）。
- IDの規則（`^[a-z0-9][a-z0-9-]*$`）に合わないIDは作り直す。今のパーサーはHTMLコメントの無いNoteや補足行に、日本語のタイトルからIDを作っているためである。作り直したIDは、親（親が無ければProject）のIDに、Noteなら `-note`、チェックボックスなら `-task` を付けた形にする（重複したら `-2`、`-3` と番号を付ける）。変換時に一覧を表示する。
- 構造はパーサーの結果（今の画面に表示されている親子関係）を優先する。`.meta.md` の `parent` / `related_item` は使わない。
- 期限は、今の画面と同じくタイトルの日付から取る。タイトルに日付が無い場合だけ `.meta.md` の `due` を使う。
- DBに既にProjectが1件でもある場合は取り込まない。二重に取り込まないためである。
- 一致の確認: Project、Item、親子関係、並び順、種類（未完了・完了・Note）、タイトル、関連リンク、タイトル由来の期限が、今のパーサーの結果と同じであること。`.meta.md` から補った期限（タイトルに日付が無いもの）は差分として扱わず、一覧を表示する。
- 選択中のContextが作り直したIDを指している場合は警告を表示する。正本を切り替えるときに、Contextを新しいIDに付け替える。

## Backup

- `POST /api/tasks/backup`（CLIは `backup [--keep N]`）で、サーバーを止めずにDBを複写する。SQLiteのオンラインバックアップ（Pythonの `sqlite3.Connection.backup`）を使うので、書き込み中でも壊れた複写にならない。
- 保存先は `data/backups/tasks-<日時>.db`（`TASK_BACKUP_DIR` で変えられる）。新しいものから `keep` 件（既定10件）だけ残し、古いものは消す。
- 戻すときは、サーバーを止めてから、残したいバックアップを `data/tasks.db` に複写して起動し直す。
- 複写もDBを開けるサーバーの中で行う（DBを開くのはサーバーだけ、という決まりを守る）。
