# Testing Policy

今は自動テストを置かない（2026-12-02 ユーザー決定）。画面とAPIの形がまだ大きく変わる段階で、テストの追加と保守が作業を重くしていたため、`tests/`（pytestの単体・APIテスト）と `e2e/`（Playwrightのブラウザテスト）を、そのためのDockerfile・依存・Composeのサービスと一緒に外した。

代わりの確かめ方:

- 画面を変えたら、`docker compose exec viewer npm run check` で型とlintを確かめ、動いている画面（`http://localhost:5173/task-viewer/`）で、Tasks画面と看板でCurrent Contextが確認・更新できるかを見る。
- API・ストア・CLIを変えたら、`docker compose exec api python3 -m api.tasks ...` や `python3 -m api.context --validate` を実際に動かして確かめる。
- 実データ（`data/tasks.db`）を壊さないよう、試すときはサンプルだけを入れた使い捨てのデータディレクトリ（`TASK_DATA_DIR`、[../spec/data-directory.md](../spec/data-directory.md)）を使う。

新しい振る舞いにテストを足すことは求めない。テストを戻すときは、ユーザーに確かめてから、削除したコミットの1つ前から `tests/`・`e2e/` などを取り出して使い、このファイル・`AGENTS.md`・`README.md` を合わせて直す。
