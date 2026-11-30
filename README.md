# Task Context Viewer

AIに「今どこにフォーカスしているか」を伝えられる、個人用のタスクマネージャー。タスクはSQLite（`data/tasks.db`）で管理し、WebビューとAI（CLI）の両方から扱う。Web UIはチャットを持たず、参照中のProject/Itemを `data/current-context.json` に保存する。

このディレクトリで開いたAI/CLIセッションは、保存済みのCurrent Contextとタスクツリーを読んで、ユーザーが画面で選んでいる作業対象を参照できる。

検索文字列、Workspace/Project、Open/All/Done/Notes のフィルタはブラウザの `localStorage` に保存され、リロード後も同じ条件で復元される。

## Run

ローカル環境を汚さないため、サービス起動はComposeを使う。

```sh
docker compose up -d task-viewer
```

Open:

```text
http://localhost:4173/task-viewer/
```

Stop:

```sh
docker compose down
```

タスクのデータ（`data/` 配下）は社内リンクなどを含む個人データのため、gitで管理しない（詳細は [docs/spec/data-directory.md](docs/spec/data-directory.md)）。新しい環境で試すときは、サーバーを起動したあとにサンプルを取り込む。

```sh
docker compose exec task-viewer python3 -m task_viewer.import_markdown --task-file data/samples/2026h2.example.md
```

The FastAPI service is the only process that opens `data/tasks.db`. It serves the viewer, the task API used by the viewer and the CLI, stores the current context, writes an AI-readable context snapshot, and appends context selection history.

## Viewer

`http://localhost:4173/task-viewer/` でできること（詳しい決まりは各リンク先）:

- **Tasks / 看板の2つのタブ**: Tasks は親子関係のツリー、看板は状態ごとの5列（[docs/spec/board.md](docs/spec/board.md)）。
- **AIに伝える選択**: 各行・カード右端のチェックボックスで選ぶ（複数可）。選択はAI/CLIから読める（[docs/spec/current-context.md](docs/spec/current-context.md)）。
- **タスクの操作**: 状態ラベルで完了・再開、看板のドラッグか「移動先」で状態変更、1件選んでいるときは「ここに追加」、「編集」でタイトル・状態・期限の変更と削除、「＋ Project」でProjectの追加・クローズ。どれも「元に戻す」付き（[docs/spec/editing.md](docs/spec/editing.md)）。
- **自動反映**: AI/CLIでの変更は数秒以内に画面に出る。サーバーが止まると表示を残したまま知らせ、戻ると読み直す（[docs/policies/ui-priority.md](docs/policies/ui-priority.md)）。

## Test

テストはコンテナで実行する。pytest などの開発用依存は `test` サービスのイメージにだけ入り、本番用のイメージには入らない。

```sh
docker compose run --rm --build test
```

画面の主な操作（読み込み、タブ、選択、完了・再開、看板の移動、編集・削除、ここに追加、自動反映、空の状態）は、ブラウザを動かすテスト（Playwright）で確かめる。テストごとにサンプルデータの入った専用サーバーを立てるので、実データには触れない。初回はブラウザ入りのイメージを取得するため時間がかかる。

```sh
docker compose run --rm --build e2e
```

## Viewer development

画面は `viewer/`（Vite + React + TypeScript）で作る。UIは Tailwind CSS（v4、`@tailwindcss/vite`）、アイコンは Phosphor Icons（`@phosphor-icons/react`）、フォントは Noto Sans JP（`@fontsource/noto-sans-jp`）で、どれもビルドに同梱し、CDNからは読み込まない。

画面を変えたら、Nodeのコンテナでビルドする（ホストには何も入れない。`node_modules` はコンテナ内の匿名volumeに置く）:

```sh
docker compose run --rm viewer
```

`npm ci`、`npm run lint`、`npm run build` を実行し、`task_viewer/static/` を作り直す（中身は毎回消して書き直す）。FastAPIはそこを `/task-viewer/` で配信する。ファイル名にハッシュが付くので、キャッシュ対策の手作業は要らない。Tailwindは `viewer/src/` で使ったクラスだけを生成し、色などのテーマは `viewer/src/index.css` の `@theme` に置く。生成した `task_viewer/static/` もコミットする（新しい環境でも `docker compose up -d task-viewer` だけで画面が出るように）。

編集しながら確かめるときは、Viteの開発サーバー（自動再読み込み）を使う。APIは起動中の `task-viewer` に中継する:

```sh
docker compose --profile tools up viewer-dev
```

Open `http://localhost:5173/task-viewer/`（ポート5173）。止めるときは `Ctrl+C` のあと `docker compose --profile tools stop viewer-dev`。

## Local AI Context and Tasks

Pythonはホストに入れないので、コマンドは起動中の `task-viewer` コンテナ内で実行する。

Show the Project/Item currently selected in the viewer:

```sh
docker compose exec task-viewer python3 -m task_viewer.context
```

Other forms: `--prompt` (compact), `--json` (machine-readable), `--write-md` (refresh `data/current-context.md`), `--validate` (check for stale selections or risky parent-child states).

Read and change tasks (details: [docs/spec/task-cli.md](docs/spec/task-cli.md)):

```sh
docker compose exec task-viewer python3 -m task_viewer.tasks list --json
docker compose exec task-viewer python3 -m task_viewer.tasks add "メモ" --in-context --kind note
docker compose exec task-viewer python3 -m task_viewer.tasks done <id>
docker compose exec task-viewer python3 -m task_viewer.tasks export --output data/export.json
docker compose exec task-viewer python3 -m task_viewer.tasks backup
```

`data/current-context.md` is the human/AI-readable snapshot of the selected context; it can be read even when the server is down. `data/context-history.jsonl` records context selection changes as append-only history.
