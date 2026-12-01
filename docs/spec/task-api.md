# Task API

状態: 実装済み・運用中（2026-11-29 に正本へ切り替え）。保存形式は [task-store.md](./task-store.md)。

Webビューと CLI（AI）が共通で使うHTTP API。正本のSQLite（`data/tasks.db`）を開くのは、このAPIを提供するサーバーだけである。

## Concurrency

HTTPの条件付きリクエストで衝突を検知する（RFC 9110 の `ETag` / `If-Match`）。

- 読み取りのレスポンスは `ETag: "rev-<revision>"` を返す。
- 書き込みのリクエストは `If-Match: "rev-<revision>"` を必須にする。
  - `If-Match` が無い: `428 Precondition Required`。
  - 版番号がサーバーの現在値と違う: `412 Precondition Failed`。本文に現在の `revision` を入れる。
- クライアントは412を受けたら読み直し、内容を確認してからやり直す。黙って再送しない。

## Endpoints

### `POST /api/tasks/import`

空のDBに、タスク全体（[task-store.md](./task-store.md) の「JSON export」と同じ形式）を一度に読み込む。Markdownからの変換（同じく「Migration from Markdown」）と、エクスポートしたJSONからの復元に使う。DBにProjectが1件でもあれば `422` で断る。`If-Match` は不要。

```json
{ "source": "import", "snapshot": { "workspaces": [], "projects": [], "items": [] } }
```

### `POST /api/tasks/backup`

DBを `data/backups/` に複写する。本文は `{ "keep": 10 }`（残す件数）。結果は `{ "file": "tasks-<日時>.db", "revision": 3, "kept": 2, "removed": [], "directory": "data/backups" }`。詳しくは [task-store.md](./task-store.md) の Backup。

### `GET /api/tasks/history`

最近の変更を新しい順に返す。`?limit=N`（既定20、最大200）。`?item=<id>` を付けると、そのItem（またはProject）を `id`・`parent`・`project` に持つ操作だけを残し、それを含む変更だけを返す（詳細パネルと CLI の `history --item` が使う）。WebビューとAIの両方が書き換えるので、誰が（`source`: `web` / `cli` / `import`）いつ何を変えたかを確かめるために使う。

```json
{ "revision": 3, "entries": [{ "revision": 3, "changedAt": "2026-11-29T23:30:05+09:00", "source": "web", "operations": [{ "op": "complete_item", "id": "switch-install" }] }] }
```

### `GET /api/revision`

変更の有無だけを軽く確かめるためのAPI。`{ "revision": <タスクの版番号>, "contextUpdatedAt": "<Contextの最終更新日時>" }` を返す。Webビューはこれを定期的に呼び、AI / CLI や別のタブでの変更を拾う（[../policies/ui-priority.md](../policies/ui-priority.md)）。

### `GET /api/tasks`

タスク全体を、[task-store.md](./task-store.md) の「JSON export」と同じ形式で返す。`ETag` 付き。CLIの `export` もこれを使う。

### `POST /api/tasks/operations`

1つ以上の操作をまとめて適用する。全部成功するか、全部取り消されるかのどちらかで、途中まで適用された状態にはならない。

```json
{
  "source": "cli",
  "operations": [
    { "op": "add_item", "project": "monitoring", "parent": "monitoring-alerts", "kind": "note", "title": "Threshold raised to 90%" },
    { "op": "complete_item", "id": "monitoring-alerts" }
  ]
}
```

成功時は `200` で、新しい `revision`（`ETag` にも入る）と、作成・変更されたIDを返す。

```json
{ "revision": 43, "created": ["monitoring-alerts-note-1"], "changed": ["monitoring-alerts"] }
```

繰り返しのタスクを完了にすると、作った次の回のIDも `created` に入る（[task-store.md](./task-store.md) の Recurrence）。

検証エラーは `422` で、どの操作の何がだめかを返す。

```json
{ "error": "validation", "operation": 0, "field": "parent", "message": "parent must belong to the same project" }
```

### 既存のエンドポイント

- `GET /api/task-state`、`GET /api/context`、`POST /api/context`: タスクはDBから作る。`GET /api/task-state` は `revision` と `ETag` を返し（各Itemは期限・開始日・優先度・ラベルを含む）、Webビューは更新時にこれを `If-Match` で送る。`GET /api/task-state` と `GET /api/context` は、選択中の場所への追加先 `addTarget`（[current-context.md](./current-context.md)）も返す。`GET /api/context` は `?today=N` で今日候補の件数を指定できる。`POST /api/context` は選択の一覧 `selections` 全体（[current-context.md](./current-context.md)）と `mode`、`scope`、`source`（既定 `task-viewer`）を受け取り、前の選択を置き換える。ContextはDBとは別ファイルなので、`If-Match` は不要。
- `GET /api/task-markdown`: 廃止した（2026-11-29、正本の切り替えとWebビューの「Markdown」画面の廃止に合わせて）。

## Operations

| op | 必須 | 任意 | 内容 |
| --- | --- | --- | --- |
| `add_workspace` | `id`, `label` | `note` | Workspaceを作る。 |
| `add_project` | `workspace`, `title` | `id`, `status`, `owner`, `keywords`, `links`, `period` | Projectを作る。`id` 省略時はタイトルから作る。 |
| `update_project` | `id` | `title`, `status`, `owner`, `keywords`, `links`, `period`, `workspace` | Projectを変更する。`status` を `closed` にすると `closed` に操作日が入る（自動では閉じない）。 |
| `add_item` | `project`, `title` | `id`, `parent`, `kind`（既定 `task`）, `status`, `due`, `start`, `priority`, `owner`, `assignee`, `tags`, `position` | Itemを作る。`id` 省略時はタイトルから作り、重複したら番号を付ける。 |
| `update_item` | `id` | `title`, `kind`, `status`, `due`, `start`, `priority`, `owner`, `assignee`, `blockedBy`, `recurrence`, `tags` | 指定したフィールドだけ変える。 |
| `complete_item` | `id` | | 完了にする（[task-store.md](./task-store.md) の完了の規則）。 |
| `reopen_item` | `id` | | 未完了に戻す。 |
| `move_item` | `id` | `project`, `parent`, `position` | 所属・親・並び順を変える。 |
| `delete_item` | `id` | | 削除する。子があれば422。 |
| `delete_project` | `id` | | Projectを削除する。タスクやメモが1件でもあれば422。 |

`position` は兄弟の中での位置。`{ "before": "<id>" }`、`{ "after": "<id>" }`、`"first"`、`"last"`（既定）のどれか。

`status` を `update_item` で `done` にした場合も、`complete_item` と同じ規則（`completed` の記録など）を適用する。

## Errors

| status | 意味 |
| --- | --- |
| `404` | 指定したIDが無い。 |
| `412` | 版番号が古い（他から更新された）。 |
| `422` | 検証エラー。 |
| `428` | `If-Match` が無い。 |
| `503` | DBを開けない、または書き込めない。 |
