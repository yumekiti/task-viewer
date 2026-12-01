# Task Context Viewer

AIに「今どこにフォーカスしているか」を伝えられる、個人用のタスクマネージャー。タスクはSQLite（`data/tasks.db`）で管理し、WebビューとAI（CLI）の両方から扱う。Web UIはチャットを持たず、参照中のProject/Itemを `data/current-context.json` に保存する。

このディレクトリで開いたAI/CLIセッションは、保存済みのCurrent Contextとタスクツリーを読んで、ユーザーが画面で選んでいる作業対象を参照できる。

検索文字列、Workspace/Project、Open/All/Done/Notes、優先度・ラベル・期限の絞り込みはブラウザの `localStorage` に保存され、リロード後も同じ条件で復元される（決まりは [docs/spec/filters.md](docs/spec/filters.md)）。

## Run

ローカル環境を汚さないため、サービス起動はComposeを使う。コンテナは2つで、どちらも同じコマンドで起動する。

| サービス | 役割 | ポート |
| --- | --- | --- |
| `api` | FastAPI（`api/`）。タスクのAPIと、`data/tasks.db` を開く唯一のプロセス。AI用のCLIもこのコンテナで動かす。 | 4173 |
| `viewer` | Vite（`viewer/`）。画面を配信し、`/api` を `api` に中継する。 | 5173 |

```sh
docker compose up -d
```

Open:

```text
http://localhost:5173/task-viewer/
```

`viewer` は起動のたびに `npm ci` を実行するので、画面が開けるまで十数秒かかる（`docker compose logs -f viewer` で進み具合が見える）。`http://localhost:4173/` を開いても画面に転送される。

Stop:

```sh
docker compose down
```

タスクのデータ（`data/` 配下）は社内リンクなどを含む個人データのため、gitで管理しない（詳細は [docs/spec/data-directory.md](docs/spec/data-directory.md)）。新しい環境で試すときは、サーバーを起動したあとにサンプルを取り込む。

```sh
docker compose exec api python3 -m api.import_markdown --task-file data/samples/2026h2.example.md
```

The `api` service is the only process that opens `data/tasks.db`. It serves the task API used by the viewer and the CLI, stores the current context, writes an AI-readable context snapshot, and appends context selection history.

## Viewer

`http://localhost:5173/task-viewer/` でできること（詳しい決まりは各リンク先）:

- **Tasks / 看板 / カレンダー / 表の4つのタブ**: Tasks は親子関係のツリー、看板は状態ごとの5列（[docs/spec/board.md](docs/spec/board.md)）、カレンダーは期限を月の表に並べ、ドラッグで期限を変える（[docs/spec/calendar.md](docs/spec/calendar.md)）、表はタスクを1行ずつ並べて並べ替え・グループ分けする（[docs/spec/table.md](docs/spec/table.md)）。
- **AIに伝える選択**: 各行・カード右端のチェックボックスで選ぶ（複数可）。選択はAI/CLIから読める（[docs/spec/current-context.md](docs/spec/current-context.md)）。
- **タスクの操作**: 状態ラベルで完了・再開、看板のドラッグか「移動」セレクトで状態変更、1件選んでいるときは「ここに追加」、看板の列やProjectの見出しから「その場で追加」、「編集」でタイトル・状態・優先度・開始日・期限・ラベルの変更と削除、「＋ Project」でProjectの追加・クローズ。どれも「元に戻す」付き（[docs/spec/editing.md](docs/spec/editing.md)）。
- **詳細パネル**: 各行・カードの「詳細」で、経路・子・メモ・変更履歴を右に重ねて見る（[docs/spec/detail-panel.md](docs/spec/detail-panel.md)）。
- **キーボード操作**: j / k で移動、Space で詳細、e で編集、x で完了、Ctrl / ⌘ + K でコマンドメニュー、? で一覧（[docs/spec/shortcuts.md](docs/spec/shortcuts.md)）。
- **ダークモード**: ヘッダーのボタンで 自動（OSに合わせる）/ ライト / ダーク を切り替える（[docs/policies/ui-priority.md](docs/policies/ui-priority.md)）。
- **自動反映**: AI/CLIでの変更は数秒以内に画面に出る。サーバーが止まると表示を残したまま知らせ、戻ると読み直す（[docs/policies/ui-priority.md](docs/policies/ui-priority.md)）。

## Test

今は自動テストを置いていない。変更の確かめ方は [docs/policies/testing.md](docs/policies/testing.md) に従う。

## Viewer development

画面は `viewer/`（Vite + React + TypeScript）で作る。UIは Tailwind CSS（v4、`@tailwindcss/vite`）、アイコンは Phosphor Icons（`@phosphor-icons/react`）、フォントは Noto Sans JP（`@fontsource/noto-sans-jp`）で、どれも `viewer` コンテナの中の `node_modules` から配信し、CDNからは読み込まない。

ビルドの手順は無い。`viewer/src/` を保存すると、`viewer` コンテナのViteがすぐ画面に反映する。Tailwindは `viewer/src/` で使ったクラスを自動で生成し、色などのテーマは `viewer/src/index.css` の `@theme` に置く。`node_modules` はDockerのvolume（`viewer-node-modules`）に置き、ホストには作らない。

UIを変えたら、型とlintを確かめる（起動中の `viewer` コンテナで実行）:

```sh
docker compose exec viewer npm run check
```

パッケージを足したり `package.json` を変えたりしたら、`docker compose restart viewer` で入れ直す。

## Local AI Context and Tasks

Pythonはホストに入れないので、コマンドは起動中の `api` コンテナ内で実行する。

Show the Project/Item currently selected in the viewer:

```sh
docker compose exec api python3 -m api.context
```

Other forms: `--prompt` (compact), `--json` (machine-readable), `--write-md` (refresh `data/current-context.md`), `--validate` (check for stale selections or risky parent-child states).

Read and change tasks (details: [docs/spec/task-cli.md](docs/spec/task-cli.md)):

```sh
docker compose exec api python3 -m api.tasks list --json
docker compose exec api python3 -m api.tasks add "メモ" --in-context --kind note
docker compose exec api python3 -m api.tasks done <id>
docker compose exec api python3 -m api.tasks export --output data/export.json
docker compose exec api python3 -m api.tasks backup
```

`data/current-context.md` is the human/AI-readable snapshot of the selected context; it can be read even when the server is down. `data/context-history.jsonl` records context selection changes as append-only history.
