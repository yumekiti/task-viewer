# Documentation

このディレクトリには、タスク管理ツール構想と試作の設計メモを置く。ディレクトリ構成のルールは [policies/documentation.md](./policies/documentation.md) の Docs Structure Policy に従う。

## product: 構想と試作

- [product/concept.md](./product/concept.md): 文脈ごとに蓄積できる行動・知識管理の全体構想。
- [product/prototype-ideas.md](./product/prototype-ideas.md): 試作案と現在のプロトタイプで試していること。
- [product/storage-direction.md](./product/storage-direction.md): Markdownから、WebビューとAIで管理するSQLiteへ移す方針と設計の前提。

## spec: 振る舞いとデータ形式

- [spec/markdown-task-format.md](./spec/markdown-task-format.md): 旧形式。Markdownでタスクとメタ情報を持つ形式（取り込みの入力形式としてのみ有効）。
- [spec/metadata-design.md](./spec/metadata-design.md): 旧形式。`.meta.md` のライフサイクル情報（値の一覧はSQLiteのスキーマに引き継いだ）。
- [spec/append-routing.md](./spec/append-routing.md): 曖昧な入力に対する追記先解決の方針。
- [spec/data-directory.md](./spec/data-directory.md): `data/` に置くファイル、パス設定、サンプル、`tasks/` 廃止の記録。
- [spec/current-context.md](./spec/current-context.md): AIに伝える選択（複数選択）の形式、選び方、`--in-context` の規則。
- [spec/board.md](./spec/board.md): 看板タブの列、カード、絞り込み、カードの移動。
- [spec/detail-panel.md](./spec/detail-panel.md): タスクの詳細パネル（経路、子、メモ、変更履歴）。
- [spec/shortcuts.md](./spec/shortcuts.md): キーボードのショートカットとコマンドメニュー。
- [spec/calendar.md](./spec/calendar.md): カレンダーのタブ（月の表、狭い画面の日付一覧、ドラッグで期限変更）。
- [spec/table.md](./spec/table.md): 表のタブ（列、見出しでの並べ替え、グループ分け）。
- [spec/filters.md](./spec/filters.md): 検索・Workspace/Project・種類・優先度・ラベル・期限の絞り込み、看板の並べ替え、保存した条件。
- [spec/editing.md](./spec/editing.md): 画面でのタスク・メモの編集と削除、その場で追加、手での並べ替え、Projectの追加・編集・クローズ・削除。
- [spec/task-store.md](./spec/task-store.md): SQLiteのスキーマ、不変条件、更新の規則、書き込み手順、JSONのエクスポート形式。
- [spec/task-api.md](./spec/task-api.md): WebビューとCLIが共通で使う更新API。
- [spec/task-cli.md](./spec/task-cli.md): AIがタスクを読み書きするCLI。

## design: UI/UXの判断基準

- [design/design-prompt.md](./design/design-prompt.md): UI/UXレビューとデザイン改善時に参照する評価観点。

## architecture: 実装構成

- [architecture/overview.md](./architecture/overview.md): モジュール構成とAI/CLIセッションからの参照方法。

## policies: 運用ルール

- [policies/documentation.md](./policies/documentation.md): ドキュメント自動更新、docs構成ルール、docs整合性チェック、変更時の扱い。
- [policies/research.md](./policies/research.md): 判断前のインターネット調査。
- [policies/stewardship.md](./policies/stewardship.md): プロジェクトの方向性を考えた作業。
- [policies/ui-priority.md](./policies/ui-priority.md): UI変更時の優先順位。
- [policies/testing.md](./policies/testing.md): 今は自動テストを置かないことと、代わりの確かめ方。
- [policies/cleanup.md](./policies/cleanup.md): 不要ファイルの整理。
- [policies/commit.md](./policies/commit.md): コミットの単位と手順。
- [policies/todo-list.md](./policies/todo-list.md): やることが複数あるときは `TODO.md` に書き出して進める。
- [policies/local-environment.md](./policies/local-environment.md): コンテナ優先のローカル環境運用。
- [policies/information-completeness.md](./policies/information-completeness.md): 情報の完全性・省略防止。
- [policies/language.md](./policies/language.md): ユーザーへの回答は日本語で書く。

構想やUIの挙動を変更した場合は、関連するドキュメントも同時に更新する。
