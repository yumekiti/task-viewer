# Task store (SQLite)

状態: 設計案（レビュー待ち）。実装・切り替えはまだ。切り替えるまでの現行仕様は [data-directory.md](./data-directory.md) と [markdown-task-format.md](./markdown-task-format.md)。方針の経緯は [../product/storage-direction.md](../product/storage-direction.md)。

タスクの正本をSQLiteで持ち、読みやすいJSONを書き出す。DBを開くのは起動中のサーバーだけで、WebビューもCLI（AI）もサーバーのAPIを通して読み書きする（API: [task-api.md](./task-api.md)、CLI: [task-cli.md](./task-cli.md)）。

## Files

すべて `data/` に置く。パスは `task_viewer/paths.py` で解決する。

| ファイル | 役割 |
| --- | --- |
| `data/tasks.db` | タスクの正本（SQLite）。Workspace、Project、Item、変更履歴。 |
| `data/tasks.json` | 書き出し（エクスポート）。更新が成功するたびにサーバーが書き直す。人間やAIが中身を確認するため、およびバックアップ用。**編集しても正本には反映されない。** |
| `data/current-context.json` | 選択中のContext。今と同じ。 |
| `data/current-context.md` | Contextスナップショット。今と同じ。 |
| `data/context-history.jsonl` | Context選択の履歴。今と同じ。 |

Contextをデータベースに入れないのは、Context選択は頻繁に変わるため。同じ版番号で管理すると、選択を変えるたびに版番号が進み、タスク編集が無関係な理由で衝突する。また、AIが `current-context.md` をそのまま読める今の形を保つ。

## SQLite settings

- 標準ライブラリの `sqlite3` を使う。追加の依存は入れない。
- **DBを開くのはサーバーのプロセスだけ**にする。CLIもDBを直接開かず、APIを使う。WindowsホストのフォルダをDockerで共有した場所（`data/`）では、プロセス間のファイルロックが信頼できないためである。プロセスが1つなら、プロセス間のロックは発生しない。
- `journal_mode` は既定の `DELETE` のまま使い、WALにしない。WALは共有メモリのファイルを使うので、共有フォルダでは動かないことがある。
- `PRAGMA foreign_keys = ON` を接続のたびに設定する。
- サーバー内では書き込みを1つずつ処理する（スレッドロック）。

確認が必要なリスク: 上の設定でも、Windowsホストと共有したフォルダでSQLiteが正しく動くかは、実装時に実環境で確認する。問題が出た場合は、DBをDockerの名前付きボリューム（Linux側のファイルシステム）に置き、`data/tasks.json` の書き出しだけをホストと共有したフォルダに置く構成に切り替える。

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
- `kind` が `task` / `schedule` のときの `status`: `open`、`waiting`、`blocked`、`delegated`、`verify`、`done`、`closed`。参照情報（`note`、`link`、`decision`、`completion`）のとき: `context`、`waiting`、`delegated`、`verify`、`closed`。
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
- `task` / `schedule` が `done` / `closed` なら `completed` が入っている。それ以外の状態なら `completed` は `NULL`。

## Update rules

更新の規則はサーバー内の共通の更新処理（`task_viewer/store.py`）だけに実装し、WebビューとCLIのどちらから更新しても同じ結果にする。日付は操作した日（Asia/Tokyo）。

- **作成**: `created` と `updated` を操作日にする。`source` に作成元を入れる。
- **変更**: `updated` を操作日にする。
- **完了**: `status` を `done`、`completed` と `updated` を操作日、`blocked_by` を `NULL` にする。
- **再開**: `status` を `open`、`completed` を `NULL`、`updated` を操作日にする。
- **子の追加**: 親子関係は明示的に指定したときだけ作る。タイトルが似ているだけで既存Itemの子にしない（[append-routing.md](./append-routing.md)）。
- **削除**: 子を持つItemは削除できない。先に子を移動するか削除する。
- **移動**: 別Projectへ移す場合、子も一緒に移る。親を変える場合、循環しないことを確認する。
- **Projectの自動クローズ**: 今の `metadata-design.md` には「行動が必要なItemが無くなったらProjectを `closed` にする」規則がある。引き継ぐかは未決（[../product/storage-direction.md](../product/storage-direction.md) の未決事項）。

## Writing

1. サーバー内のロックを取る。
2. `BEGIN IMMEDIATE` でトランザクションを始める。
3. `meta.revision` が依頼元の版番号と一致するか確認する。違えば取り消して衝突として返す。
4. 操作を順に適用し、不変条件を検証する。
5. `meta.revision` を1増やし、`meta.updated_at` を更新する。
6. `history` に1行追加する。
7. `COMMIT` する。
8. `data/tasks.json` を書き出す。

書き出しは、同じディレクトリの一時ファイルに書いてから `os.replace` で置き換える。失敗しても正本（DB）の更新は取り消さず、警告を記録して、次の更新や `export` で書き直す。

## JSON export

`data/tasks.json` と、CLIの `export` / APIの `GET /api/tasks` は同じ形式で出す。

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
      "keywords": ["switch", "cutover"],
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
- AIや人間が確認のために `data/tasks.json` を直接読むことは妨げない。直接読む場合、内容は最後に書き出した時点のもので、`revision` で新しさを確認できる。
- `data/tasks.db` と `data/tasks.json` を直接書き換えてはいけない。

## Migration from Markdown

`python3 -m task_viewer.import_markdown` で `data/2026h2.md` と `data/2026h2.meta.md` から `data/tasks.db` を一度だけ作る。

- 構造（Workspace、Project、Itemの親子関係、表示順）は今のパーサー（`task_viewer/model.py`）の結果から作る。
- 状態、日付、担当などは `.meta.md` の表から補う。`unknown` は `NULL` にする。
- 期（2026h2）の扱いは未決事項。
- 既に `data/tasks.db` がある場合は上書きしない。
- 変換後、変換前後で `/api/task-state` 相当の出力（Project数、未完了・完了・Note数、親子関係、今日候補）を比べ、一致することを確認する。
