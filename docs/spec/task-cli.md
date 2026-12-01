# Task CLI

状態: 実装済み・運用中（2026-11-29 に正本へ切り替え）。API は [task-api.md](./task-api.md)、保存形式は [task-store.md](./task-store.md)。

AIがタスクを読み書きする窓口。読み書きともサーバーのAPIを通し、`data/tasks.db` を直接開かない。

## Running

ホストにPythonを入れないので、CLIはコンテナ内で動かす。サーバーが起動している前提で、そのコンテナの中で実行する。

```sh
docker compose up -d api
docker compose exec api python3 -m api.tasks <command>
```

- CLIの接続先は環境変数 `TASK_API_URL`。既定値は `http://127.0.0.1:80`（サーバーと同じコンテナで実行する前提）。
- サーバーに接続できない場合は、終了コード `4` で終わり、`docker compose up -d api` で起動するよう表示する。

既存の `python3 -m api.context`（読み取り専用）はそのまま残す。

## Output

- 既定は人が読める表示。`--json` を付けるとJSONで出す。AIは `--json` を使う。
- 読み取りの結果には、そのときの `revision` を含める。
- 人が読める表示の各行は `[ ] <id>  <タイトル>  due:<期限>  start:<開始日>  [<状態>]  priority:<優先度>  labels:<ラベル,…>  repeat:<規則>` の形で、値のあるものだけを出す（状態は未着手・完了以外、優先度は普通以外のとき）。`python3 -m api.context` の出力（既定、`--prompt`、`--write-md`）も、タイトルの後ろに `(priority: high; start: 2026-12-01; labels: a, b; repeats: weekly:thu)` の形で同じ情報を付ける。

## Exit codes

| code | 意味 |
| --- | --- |
| `0` | 成功。 |
| `1` | 検証エラー（APIの422）、または指定したIDが無い（404）。 |
| `2` | 引数の誤り。 |
| `3` | 衝突。読んだ後に他から更新された（APIの412）。 |
| `4` | サーバーに接続できない。 |

## Commands

### 読み取り

| コマンド | 内容 |
| --- | --- |
| `list [--project ID] [--status open\|done\|all] [--kind KIND]` | Itemの一覧。 |
| `show <id>` | 1件の詳細。親、子、所属Projectも返す。 |
| `projects` | Projectの一覧。 |
| `export [--output PATH]` | タスク全体をJSONで書き出す（形式は [task-store.md](./task-store.md) の「JSON export」）。省略時は標準出力。自動では書き出さないので、中身をまとめて確認したいときやバックアップしたいときに使う。 |
| `history [--limit N] [--item ID]` | 最近の変更を新しい順に出す。`--item` でそのItemと子に関わる変更だけにする（`rev 3  <日時>  web  complete_item switch-install` の形）。AIは作業を始める前に、ユーザーやほかのセッションが何を変えたかをここで確かめられる。 |
| `backup [--keep N]` | サーバーを止めずにDBを `data/backups/` に複写する。新しいものから N 件（既定10件）だけ残す。 |

### 書き込み

| コマンド | 内容 |
| --- | --- |
| `add "<title>" --project ID [--parent ID] [--kind KIND] [--due DATE] [--recurrence RULE] [--tags a,b]` | Itemを作る。`--recurrence` は `daily` / `every:N` / `weekly:mon,thu` / `monthly:D`（[task-store.md](./task-store.md) の Recurrence）。 |
| `add "<title>" --in-context [--kind KIND] ...` | 選択中のContextに追加する（下記）。 |
| `update <id> [--title T] [--due DATE] [--status S] [--priority P] [--assignee A] [--blocked-by B] [--recurrence RULE] [--tags a,b]` | 変更する（`none` で値を外す）。 |
| `done <id>` | 完了にする。 |
| `reopen <id>` | 未完了に戻す。 |
| `move <id> [--project ID] [--parent ID\|--root] [--before ID\|--after ID]` | 移動する。 |
| `delete <id>` | 削除する。子があれば失敗する。 |
| `add-project "<title>" --workspace ID [--keywords a,b]` | Projectを作る。指定したWorkspaceが無ければ、同じ更新の中で作る（DBが空の状態からでも始められる）。 |
| `update-project <id> [--title T] [--status S] [--period P] [--workspace W] [--keywords a,b]` | Projectを変える（例: `--status closed` でクローズ）。 |
| `delete-project <id>` | タスクもメモも無いProjectを削除する。 |

書き込みコマンドは `--base-revision N` を受け取る。

- 指定した場合は、その版番号で `If-Match` を送る。AIが内容を読んでから判断して書く場合は、読んだときの `revision` を渡す。読んだ後に他から変更されていれば、終了コード `3` で止まる。
- 省略した場合は、直前に最新の版番号を取得して送る。この場合に衝突したのは、取得から送信までの間に別の更新が入っただけなので、少し待ってから最大5回まで取得し直して再送する（読んだ内容に基づく判断ではないため）。

## --in-context

主目的（AIに今のフォーカスを伝える）に沿って、ユーザーが「これにメモ足して」のように対象を省略したとき、AIが選択中のContextをそのまま追加先にできるようにする。

追加先は `GET /api/context` の `addTarget` を使い、CLI自身では計算しない。規則は [current-context.md](./current-context.md) の「選択を前提にした追加」に従う（[append-routing.md](./append-routing.md) の親子関係の規則と同じ考え方）。要点:

- 選択がちょうど1件のときだけ、その場所に追加する。
- 選択が0件、または2件以上なら、終了コード `1` で止める。2件以上のときは `error: ambiguous_context` と選択の一覧を返す。推測で追加しない。

## Examples

```sh
# 選択中のItemにメモを足す
docker compose exec api python3 -m api.tasks add "閾値を90%に変更した" --in-context --kind note --json

# 読んでから完了にする（読んだ後に変更されていたら止まる）
docker compose exec api python3 -m api.tasks show monitoring-alerts --json
docker compose exec api python3 -m api.tasks done monitoring-alerts --base-revision 42 --json
```
