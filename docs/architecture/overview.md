# Architecture overview

コンセプトは、Markdownタスクを読みやすく表示し、現在参照しているProject/Itemを `data/current-context.json` に保存するContext Viewer。チャットやAI判断はWeb UIの管轄外に置く。

## Modules

- `task_viewer/static/index.html`: タスク閲覧用のWebビュー。
- `task_viewer/static/app.mjs`: Webビューの実装。Tailwind CSSとPhosphor Iconsを使う。
- `task_viewer/api.py`: FastAPIサービス。`/api/task-state`、`/api/context`、タスク本文を返す `/api/task-markdown` を提供し、`/task-viewer/` で静的ファイルを配信する。
- `task_viewer/paths.py`: データファイルのパス解決。既定は `data/`。詳細は [../spec/data-directory.md](../spec/data-directory.md)。
- `task_viewer/model.py`: Markdownタスクの共有パーサ。
- `task_viewer/context_state.py`: Context状態の共有。
- `task_viewer/context.py`: AI/CLI向けにContextを出力するコマンド。

## AI/CLI sessions

同じディレクトリで開いたAI/CLIセッションは、`data/current-context.md` または `python3 -m task_viewer.context --prompt` で現在Context、タスクツリー由来の選択対象、今日候補を読む。
