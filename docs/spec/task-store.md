# Task store (JSON)

状態: 設計案（レビュー待ち）。実装・切り替えはまだ。切り替えるまでの現行仕様は [data-directory.md](./data-directory.md) と [markdown-task-format.md](./markdown-task-format.md)。方針の経緯は [../product/storage-direction.md](../product/storage-direction.md)。

タスクの正本を1つのJSONファイルで持つ。書き込むのは起動中のサーバーだけで、WebビューもCLI（AI）もサーバーのAPIを通して更新する（API: [task-api.md](./task-api.md)、CLI: [task-cli.md](./task-cli.md)）。

## Files

すべて `data/` に置く。パスは `task_viewer/paths.py` で解決する。

| ファイル | 役割 |
| --- | --- |
| `data/tasks.json` | タスクの正本。Workspace、Project、Item。 |
| `data/tasks.json.bak` | 直前の版。保存のたびに1つ前の内容で上書きする。 |
| `data/task-history.jsonl` | タスク変更の履歴。1回の更新ごとに1行追記する。 |
| `data/current-context.json` | 選択中のContext。今と同じ。 |
| `data/current-context.md` | Contextスナップショット。今と同じ。 |
| `data/context-history.jsonl` | Context選択の履歴。今と同じ。 |

Contextを `tasks.json` に入れないのは、Context選択は頻繁に変わるため。同じファイルにすると、選択を変えるたびに版番号が進み、タスク編集が無関係な理由で衝突する。

## Top-level structure

```json
{
  "schemaVersion": 1,
  "revision": 42,
  "updatedAt": "2026-11-29T10:00:00+09:00",
  "workspaces": [],
  "projects": [],
  "items": []
}
```

| フィールド | 意味 |
| --- | --- |
| `schemaVersion` | ファイル形式のバージョン。形式を変えるときに上げ、読み込み時に移行する。 |
| `revision` | 版番号。更新が成功するたびに1増える。衝突検知に使う。 |
| `updatedAt` | 最後に更新した日時（ISO 8601、Asia/Tokyo）。 |
| `workspaces` / `projects` / `items` | 配列。配列内の順番が表示順になる。 |

## Workspace

```json
{ "id": "infra", "label": "infra", "note": "infrastructure work" }
```

## Project

```json
{
  "id": "switch-replacement",
  "workspace": "infra",
  "title": "Network switch replacement",
  "status": "active",
  "owner": null,
  "created": null,
  "updated": "2026-11-29",
  "closed": null,
  "keywords": ["switch", "cutover"],
  "links": [{ "title": "Replacement plan", "url": "https://example.com/switch-plan" }]
}
```

- `status`: `active`、`waiting`、`blocked`、`mostly-done`、`closed`、`not-started`、`recurring`、`low-priority`（今の `metadata-design.md` と同じ値）。
- `keywords`: 今の `routing keywords`。
- `links`: 今のMarkdownの `Related:` 行。

## Item

TaskもNoteも1つの `items` 配列に入れ、`kind` で区別する。今の Action Items と Reference Items を1つにまとめ、`parent` と `related_item` も `parent` に統一する。

```json
{
  "id": "switch-install",
  "project": "switch-replacement",
  "parent": null,
  "kind": "task",
  "status": "open",
  "title": "Install switches on site",
  "priority": "normal",
  "owner": null,
  "assignee": null,
  "created": "2026-11-01",
  "updated": "2026-11-29",
  "start": null,
  "due": "2026-12-10",
  "completed": null,
  "recurrence": null,
  "blockedBy": null,
  "source": "web",
  "tags": ["install"]
}
```

| フィールド | 意味 |
| --- | --- |
| `id` | 全Item・全Projectを通して一意。`^[a-z0-9][a-z0-9-]*$`。作った後は変えない。 |
| `project` | 所属Project。 |
| `parent` | 親ItemのID。Project直下なら `null`。 |
| `kind` | 行動が必要なもの: `task`、`schedule`。参照情報: `note`、`link`、`decision`、`completion`。 |
| `status` | `task` / `schedule`: `open`、`waiting`、`blocked`、`delegated`、`verify`、`done`、`closed`。参照情報: `context`、`waiting`、`delegated`、`verify`、`closed`。 |
| `title` | 表示用の短い文。Markdownのインラインリンク `[text](url)` を書いてよく、UIはクリック可能に表示する。 |
| 日付 | `created`、`updated`、`start`、`due`、`completed` は `YYYY-MM-DD`。分からない値は `null`（今の `unknown` に当たる）。 |
| `source` | `web`、`cli`、`import` など。 |
| `tags` | 文字列の配列。 |

今の `action_required` は持たない。`kind` が `task` / `schedule` で、`status` が `done` / `closed` 以外なら「行動が必要」と導出する。同じ事実を2か所に持つと食い違うためである。

今のMarkdownでチェックボックスの下にあった補足の行（詳細、リンク）は、そのチェックボックスを `parent` にした `note` / `link` のItemになる。

## Invariants

保存の前に毎回検証し、1つでも破れていたら保存しない。

- `schemaVersion` が対応しているバージョンである。
- Workspace、Project、Itemの `id` が重複していない（種類をまたいでも重複しない）。
- Projectの `workspace` が存在する。
- Itemの `project` が存在する。
- Itemの `parent` が `null` か、同じProjectの存在するItemである。
- 親をたどっても自分に戻らない（循環しない）。
- `kind`、`status` が上の一覧の値である。
- 日付が `YYYY-MM-DD` か `null` である。
- `task` / `schedule` が `done` / `closed` なら `completed` が入っている。それ以外の状態なら `completed` は `null`。

## Update rules

更新の規則はサーバー内の共通の更新処理だけに実装し、WebビューとCLIのどちらから更新しても同じ結果にする。日付は操作した日（Asia/Tokyo）。

- **作成**: `created` と `updated` を操作日にする。`source` に作成元を入れる。
- **変更**: `updated` を操作日にする。
- **完了**: `status` を `done`、`completed` と `updated` を操作日、`blockedBy` を `null` にする。
- **再開**: `status` を `open`、`completed` を `null`、`updated` を操作日にする。
- **子の追加**: 親子関係は明示的に指定したときだけ作る。タイトルが似ているだけで既存Itemの子にしない（[append-routing.md](./append-routing.md)）。
- **削除**: 子を持つItemは削除できない。先に子を移動するか削除する。
- **移動**: 別Projectへ移す場合、子も一緒に移る。親を変える場合、循環しないことを確認する。
- **Projectの自動クローズ**: 今の `metadata-design.md` には「行動が必要なItemが無くなったらProjectを `closed` にする」規則がある。JSON版で引き継ぐかは未決（[../product/storage-direction.md](../product/storage-direction.md) の未決事項）。

## Saving

1. サーバー内のロック（同時に1つの更新だけを処理する）を取る。
2. ファイルを読み、`revision` が依頼元の版番号と一致するか確認する。違えば保存せず衝突として返す。
3. 更新を適用し、不変条件を検証する。
4. `revision` を1増やし、`updatedAt` を更新する。
5. 同じディレクトリに一時ファイルを作って書き込み、`fsync` する。
6. 今の `tasks.json` を `tasks.json.bak` にコピーする。
7. `os.replace` で一時ファイルを `tasks.json` に置き換える。
8. `task-history.jsonl` に1行追記する。

確認が必要なリスク: Pythonは `os.replace` の原子性をPOSIXでしか保証していない。この構成ではLinuxコンテナから、Windowsホストのフォルダを共有した `data/` に書き込む。Windows側で別のプロセス（エディタなど）がファイルを開いていると置き換えに失敗する可能性もある。実装時に実環境で確認し、失敗したら短く再試行してからエラーを返す。

## History entry

```json
{
  "changedAt": "2026-11-29T10:00:00+09:00",
  "source": "cli",
  "revision": 43,
  "operations": [{ "op": "complete_item", "id": "switch-install" }]
}
```

履歴は追記のみで、書き換えない。

## Reading

読み取りはロックなしでファイルを読む。保存は置き換えで行うので、読み手は常に完全な旧版か新版のどちらかを読む。

AIが確認のために `data/tasks.json` を直接読むことは妨げないが、直接書き換えてはいけない。

## Migration from Markdown

`python3 -m task_viewer.import_markdown` で `data/2026h2.md` と `data/2026h2.meta.md` から `data/tasks.json` を一度だけ作る。

- 構造（Workspace、Project、Itemの親子関係、表示順）は今のパーサー（`task_viewer/model.py`）の結果から作る。
- 状態、日付、担当などは `.meta.md` の表から補う。`unknown` は `null` にする。
- 期（2026h2）はファイル名から取り、全Itemに共通の値として記録するか、Projectに持たせる（未決事項）。
- 既に `data/tasks.json` がある場合は上書きしない。
- 変換後、変換前後で `/api/task-state` 相当の出力（Project数、未完了・完了・Note数、親子関係、今日候補）を比べ、一致することを確認する。
