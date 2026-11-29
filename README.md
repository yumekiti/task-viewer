# Task Context Viewer

Markdownで管理しているタスクを、親子関係を崩さず読むためのローカルビューア。Web UIはチャットを持たず、参照中のProject/Itemを `data/current-context.json` に保存する。

このディレクトリで開いたAI/CLIセッションは、保存済みのCurrent Contextとタスクツリーを読んで、ユーザーが画面で選んでいる作業対象を参照できる。サイト側は「見る、探す、選ぶ」までを担当する。

検索文字列、Workspace/Project、Open/All/Done/Notes のフィルタはブラウザの `localStorage` に保存され、リロード後も同じ条件で復元される。

## Run

タスク本文 `data/2026h2.md` と `data/2026h2.meta.md` は社内リンクなどを含む個人データのため、gitで管理しない（詳細は [docs/spec/data-directory.md](docs/spec/data-directory.md)）。初回はサンプルからコピーする。

```sh
cp data/samples/2026h2.example.md data/2026h2.md
cp data/samples/2026h2.example.meta.md data/2026h2.meta.md
```

ローカル環境を汚さないため、サービス起動はComposeを使う。

```sh
docker compose up task-viewer
```

Open:

```text
http://localhost:4173/task-viewer/
```

Stop:

```sh
docker compose down
```

The FastAPI service reads `data/2026h2.md`, exposes read APIs for the viewer, stores the current context, writes an AI-readable context snapshot, and appends context selection history.

## Test

テストはコンテナで実行する。pytest などの開発用依存は `test` サービスのイメージにだけ入り、本番用のイメージには入らない。

```sh
docker compose run --rm --build test
```

## Frontend Assets

Tailwind CSS, Phosphor Icons, and Noto Sans JP are built into local static assets. Do not load them from a CDN.

After changing Tailwind classes, theme tokens, icon assets, or font assets, rebuild:

```sh
cd task_viewer/static
npm install --cache /private/tmp/npm-cache
npm run build:assets
```

## Local AI Context

Show the Project/Item currently selected in the viewer:

```sh
python3 -m task_viewer.context
```

Compact prompt form:

```sh
python3 -m task_viewer.context --prompt
```

Machine-readable form:

```sh
python3 -m task_viewer.context --json
```

Refresh the generated Markdown snapshot:

```sh
python3 -m task_viewer.context --write-md
```

Check for stale selections or risky parent-child states:

```sh
python3 -m task_viewer.context --validate
```

The command reads `data/current-context.json` and `data/2026h2.md`. The generated `data/current-context.md` is the human/AI-readable snapshot. `data/context-history.jsonl` records context selection changes as append-only history. Future AI sessions opened in this repository should use that context before deciding where a task note or update belongs.
