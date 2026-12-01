# Architecture overview

AIに「今どこにフォーカスしているか」を伝えられるタスクマネージャー。タスクの正本はSQLite（`data/tasks.db`）で、現在参照しているProject/Itemは `data/current-context.json` に保存する。チャットやAI判断はWeb UIの管轄外に置く。

## Data flow

```text
ブラウザ ─> viewerコンテナ（Vite :5173、viewer/） ─/api─┐
                                                        ├─> apiコンテナ（FastAPI :4173、api/main.py） ─> store.py ─> data/tasks.db
AI/CLI（apiコンテナ内） ───────────────HTTP────────────┘                                            └─> data/current-context.json / .md / context-history.jsonl
```

- 画面とAPIは別のコンテナで動く。`viewer` は画面のファイルを配信し、`/api` へのリクエストを `api` に中継するだけで、データには触れない。ビルドの手順は無い（2026-12-01 ユーザー指示で、ビルドしてFastAPIから配信する形から変更）。
- DBを開くのはサーバーのプロセスだけ。WebビューもCLIも、読み書きはサーバーのAPIを通す（理由は [../spec/task-store.md](../spec/task-store.md) の SQLite settings）。
- 更新の規則と検証は `store.py` だけに実装し、WebビューとCLIのどちらから更新しても同じ結果にする。
- Webビューは `GET /api/revision` を5秒ごとに確かめ、AI / CLI での変更を自動で読み直す。

## Modules

- `viewer/`: Webビューのソース（Vite + React + TypeScript）。「Tasks」（ツリー）、「看板」（[../spec/board.md](../spec/board.md)）、「カレンダー」（[../spec/calendar.md](../spec/calendar.md)）、「表」（[../spec/table.md](../spec/table.md)）の4つのタブを持つ。UIはTailwind CSS、アイコンはPhosphor Icons（`@phosphor-icons/react`）、フォントはNoto Sans JP。`viewer` コンテナのViteが配信する（[README](../../README.md) の「Viewer development」）。
  - `viewer/src/model.ts`: 画面の状態と操作（読み込み、APIへの書き込み、元に戻す、自動反映、絞り込みの保存）。各コンポーネントは `useViewer()` で使う。
  - `viewer/src/components/`: 画面の部品（ヘッダー、ここに追加、近いもの、Project一覧、タブと絞り込み、ツリー、看板、編集ダイアログ）。
  - `viewer/src/lib/`: 表示の規則（日付・状態ラベル、ツリーの絞り込み、看板の列、絞り込みの保存）。
  - `viewer/src/api.ts`: サーバーAPIの呼び出し。
- `api/main.py`: FastAPIサービス。`/api/task-state`、`/api/context`、タスクを読み書きする `/api/tasks`、`/api/tasks/operations`、`/api/tasks/import`（[../spec/task-api.md](../spec/task-api.md)）を提供する。画面は配信せず、`/` へのアクセスは画面（`VIEWER_URL`、既定 `http://localhost:5173/task-viewer/`）に転送する。
- `api/store.py`: SQLiteのタスクストア。読み書きと更新の規則・検証をここだけに実装する（[../spec/task-store.md](../spec/task-store.md)）。
- `api/recurrence.py`: 繰り返しの規則（`daily` / `every:N` / `weekly:` / `monthly:`）の検証と次の期限の計算。ストアが完了時に使う（[../spec/task-store.md](../spec/task-store.md) の Recurrence）。
- `api/model.py`: タスクツリーの共通処理。ストアのデータを画面とContext用のツリーに変換する（`projects_from_export`）ほか、今日候補、検索、Markdownのパーサー（取り込み用）を持つ。
- `api/context_state.py`: Context状態の正規化、スナップショット生成、検証、履歴の書き込み。
- `api/context.py`: AI/CLI向けにContextを出力するコマンド。サーバーのAPI経由で読む。
- `api/tasks.py`: AI用のタスクCLI。サーバーのAPI経由で読み書きする（[../spec/task-cli.md](../spec/task-cli.md)）。
- `api/import_markdown.py`: 以前のMarkdownの正本から一度だけ取り込むスクリプト。今の画面との一致を確認してから、サーバー経由で空のDBに読み込む。
- `api/paths.py`: データファイルのパス解決。既定は `data/`。詳細は [../spec/data-directory.md](../spec/data-directory.md)。

## AI/CLI sessions

同じディレクトリで開いたAI/CLIセッションは、`data/current-context.md`、または `docker compose exec api python3 -m api.context --prompt` で現在Context、タスクツリー由来の選択対象、今日候補を読む。タスクの読み書きは `docker compose exec api python3 -m api.tasks` を使う。ホストにはPythonを入れないので、コマンドは起動中の `api` コンテナ内で実行する。
