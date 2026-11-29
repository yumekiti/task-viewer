# Architecture overview

コンセプトは、Markdownタスクを読みやすく表示し、現在参照しているProject/Itemを `data/current-context.json` に保存するContext Viewer。チャットやAI判断はWeb UIの管轄外に置く。

## Modules

- `task_viewer/static/index.html`: タスク閲覧用のWebビュー。
- `task_viewer/static/app.mjs`: Webビューの実装。Tailwind CSSとPhosphor Iconsを使う。
- `task_viewer/api.py`: FastAPIサービス。`/api/task-state`、`/api/context`、タスク本文を返す `/api/task-markdown`、SQLiteのタスクを読み書きする `/api/tasks` と `/api/tasks/operations`（[../spec/task-api.md](../spec/task-api.md)）を提供し、`/task-viewer/` で静的ファイルを配信する。
- `task_viewer/paths.py`: データファイルのパス解決。既定は `data/`。詳細は [../spec/data-directory.md](../spec/data-directory.md)。
- `task_viewer/model.py`: Markdownタスクの共有パーサ。
- `task_viewer/context_state.py`: Context状態の共有。
- `task_viewer/context.py`: AI/CLI向けにContextを出力するコマンド。
- `task_viewer/store.py`: SQLiteのタスクストア。読み書きと更新の規則・検証をここだけに実装する（[../spec/task-store.md](../spec/task-store.md)）。DBを開くのはサーバーのプロセスだけ。
- `task_viewer/tasks.py`: AI用のタスクCLI。サーバーのAPI経由で読み書きする（[../spec/task-cli.md](../spec/task-cli.md)）。
- `task_viewer/import_markdown.py`: Markdownの正本から一度だけ取り込むスクリプト。今の画面との一致を確認してから、サーバー経由で空のDBに読み込む。

正本は切り替えまでMarkdown（`data/2026h2.md`）のままで、Webビューの表示とContextはまだMarkdownから作っている。SQLiteのストア、API、CLIは実装済みだが、まだ正本ではない。

## AI/CLI sessions

同じディレクトリで開いたAI/CLIセッションは、`data/current-context.md` または `python3 -m task_viewer.context --prompt` で現在Context、タスクツリー由来の選択対象、今日候補を読む。
