# Data directory

タスクのデータベースとCurrent Contextの状態ファイルは `data/` に置く。`data/` は `.gitignore` と `.dockerignore` で除外し、gitにもDockerイメージにも入れない。社内リンクやチケット番号を含む個人データなので、リポジトリには架空のサンプル（`data/samples/`）だけを置く。

パスの解決は `task_viewer/paths.py` だけで行う。サーバー、CLI、取り込みスクリプトは同じモジュールを使い、パスを個別に組み立てない。

## Files

| ファイル | 役割 | 書く人 |
| --- | --- | --- |
| `data/tasks.db` | タスクの正本（SQLite）。形式と規則は [task-store.md](./task-store.md)。 | サーバーだけ（WebビューとCLIはAPI経由） |
| `data/backups/` | `backup` で作ったDBの複写（新しいものからN件）。 | サーバー（CLIの `backup` 経由） |
| `data/current-context.json` | Webビューで選択中のProject/Item（複数）、mode、scope。形式は [current-context.md](./current-context.md)。タスクの正本ではない。 | サーバー（`POST /api/context`） |
| `data/current-context.md` | `current-context.json` とタスクから生成する、人間/AI向けの現在Contextスナップショット。選択かタスクが変わるたびにサーバーが作り直す。サーバーが止まっていても読める。 | サーバー、`python3 -m task_viewer.context --write-md` |
| `data/context-history.jsonl` | Context選択変更のappend-only履歴。 | サーバー |
| `data/2026h2.md`、`data/2026h2.meta.md` | 以前の正本（Markdown）。SQLiteへの取り込み元として、また万一のときの控えとして残している。**編集しても画面やAIには反映されない。** | なし（読み取り専用の控え） |

`current-context.*` と `context-history.jsonl` は作業セッションごとに変わるローカル状態であり、タスクの正本ではない。タスクの追加、完了、親子関係の変更は、WebビューかCLI（[task-cli.md](./task-cli.md)）で行う。

Webビューはタスクを `/api/task-state` で受け取る。`data/` を静的ファイルとして公開しない。

## Samples

試用・テスト用のサンプルは `data/samples/` に置く（Markdown形式）。`data/` の中でこのディレクトリだけはgitで管理する（`.gitignore` で除外の対象外にしている）。架空のデータのみを置き、実データをサンプルへコピーしない。実データを誤って `data/samples/` に保存するとコミットされるので注意する。新しい環境での取り込み手順は [README.md](../../README.md) の Run に書く。

## Path variables

既定値のままで動く。変える必要があるときは、`compose.yaml` の該当サービスに `environment:` を追加するか、`docker compose run -e 変数=値 ...` で渡す。アプリはコンテナの中で動くので、ホストのシェルで設定した値や `.env` は届かない（Composeは `.env` を `compose.yaml` 内の変数の置き換えにしか使わない）。

| 変数 | 既定値 | 用途 |
| --- | --- | --- |
| `TASK_ROOT` | カレントディレクトリ | リポジトリのルート。`data/` の既定位置と表示用の相対パスの基準。 |
| `TASK_DATA_DIR` | `<TASK_ROOT>/data` | データディレクトリ全体の場所。 |
| `TASK_DB_FILE` | `<TASK_DATA_DIR>/tasks.db` | タスクの正本（SQLite）。 |
| `TASK_BACKUP_DIR` | `<TASK_DATA_DIR>/backups` | `backup` で作るDBの複写の置き場所。 |
| `TASK_FILE` | `<TASK_DATA_DIR>/2026h2.md` | 取り込みスクリプトの既定の入力。 |
| `CONTEXT_FILE` | `<TASK_DATA_DIR>/current-context.json` | 選択中のContext。 |
| `CONTEXT_MARKDOWN_FILE` | `<TASK_DATA_DIR>/current-context.md` | Contextスナップショット。 |
| `CONTEXT_HISTORY_FILE` | `<TASK_DATA_DIR>/context-history.jsonl` | Context選択履歴。 |
| `TASK_API_URL` | `http://127.0.0.1:80` | CLIの接続先。サーバーと同じコンテナで実行する前提。 |

Composeはリポジトリ全体を `/app` にマウントするので、ホストの `data/` がそのままコンテナから見える。

## 履歴

- **tasks/ の廃止（完了 2026-11-29）**: 以前はタスクのファイルを `tasks/` に置いていた。実データは `data/`、サンプルは `data/samples/` に移した。新しいデータ、コード、docsで `tasks/` を参照しない。
- **SQLiteへの切り替え（完了 2026-11-29）**: 正本を `data/2026h2.md` + `.meta.md` から `data/tasks.db` に移した。経緯は [../product/storage-direction.md](../product/storage-direction.md)。
