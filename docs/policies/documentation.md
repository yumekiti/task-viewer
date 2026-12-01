# Documentation Auto-Update Policy

このプロジェクトでは、構想、仕様、データ構造、UIフロー、プロトタイプの挙動を変更した場合、関連する `docs/` 配下のドキュメントも同時に更新する。

設計判断をチャットやコードコメントだけに残さない。次回以降の作業者やAIが同じ前提を参照できるように、将来の挙動に影響する内容は必ず `docs/` に記録する。

主な更新先:

- `docs/product/concept.md`: プロダクトの考え方、解きたい課題、主要な体験。
- `docs/product/prototype-ideas.md`: 試作案、UIで検証している仮説、MVP範囲。
- `docs/spec/append-routing.md`: タスク、メモ、ノートの追記先を決めるルール。
- `docs/spec/markdown-task-format.md`: Markdownで管理するタスクファイルとメタ情報の分離ルール。
- `docs/spec/metadata-design.md`: `.meta.md` のスキーマ、ライフサイクル、同期ルール。
- `docs/design/design-prompt.md`: UI/UXレビュー観点とデザイン改善時の判断基準。
- `docs/architecture/overview.md`: 実装構成と各モジュールの役割。
- `docs/policies/`: このプロジェクトで守る運用方針。1ポリシー1ファイル。

## Docs Structure Policy

`docs/` は内容の目的ごとにディレクトリを分け、1ファイル1トピックで管理する。ドキュメントを追加・更新するたびに、置き場所とファイル分割が適切かを考える。

ディレクトリの役割:

- `product/`: なぜ作るか、何を目指すか。構想、課題、試作案、MVP範囲。
- `spec/`: どう振る舞うべきか。データ形式、メタ情報スキーマ、追記先判定などのルール。
- `design/`: UI/UXの判断基準とレビュー観点。
- `architecture/`: どう実装されているか。モジュール構成、データの流れ、実行環境。
- `policies/`: 人間とAIが作業時に守る運用ルール。

運用ルール:

- 新しい内容を書く前に、既存ファイルに追記するか、新しいファイルに分けるかを判断する。1ファイルに別トピックが混ざり始めたら分割する。
- どのディレクトリにも当てはまらない種類の内容が増えた場合は、新しいディレクトリを作り、その役割をこのポリシーに追記する。
- ファイル名は `kebab-case.md` にする。ディレクトリ名と重複する接頭辞は付けない。
- ファイルを追加、移動、削除、分割したら、`docs/README.md` の索引、`AGENTS.md` の参照、docs間の相対リンクを同じ変更で更新する。
- 移動や分割で古いファイルが不要になった場合は、Cleanup Policyに従って削除し、空ディレクトリも残さない。

## Docs Consistency Policy

`docs/`、`AGENTS.md`、`README.md` の間で、また docs と実装の間で、情報がブレないようにする。作業のたびに関連docsを確認し、矛盾を残さない。

1つの情報は1か所に書く:

- 1つの事実やルール（値の一覧、画面構成、パス、コマンドなど）は、正本となるファイルを1つ決めてそこに書く。
- 他のファイルで必要な場合は、内容を複製せず正本へのリンクで参照する。要点を再掲する場合も、詳細な値の一覧は複製しない。
- 主な正本: 構想は `product/concept.md`、タスクの保存形式・値の一覧・更新の規則は `spec/task-store.md`、APIは `spec/task-api.md`、CLIは `spec/task-cli.md`、AIに伝える選択は `spec/current-context.md`、看板は `spec/board.md`、カレンダーは `spec/calendar.md`、表は `spec/table.md`、絞り込みは `spec/filters.md`、詳細パネルは `spec/detail-panel.md`、ショートカットとコマンドメニューは `spec/shortcuts.md`、画面での編集は `spec/editing.md`、`data/` のファイルは `spec/data-directory.md`、UIの決まりは `policies/ui-priority.md`、モジュール構成は `architecture/overview.md`、作業ルールは `policies/` の各ファイル。旧形式の `spec/markdown-task-format.md` と `spec/metadata-design.md` は取り込みの入力形式としてだけ参照する。

作業時の確認手順:

1. 作業開始時に、変更対象に関係するdocsを読む。どれが関係するか分からない場合は `docs/README.md` の索引から探す。
2. 変更する用語、画面名、パス、値、コマンドを `rg` で `docs/`、`AGENTS.md`、`README.md` 全体から検索し、同じ内容を書いている箇所をすべて洗い出す。
3. docs同士、またはdocsと実装が食い違っている場合は、実装・ユーザーの最新指示・正本の順に確認して正しい方に揃える。どちらが正しいか判断できない場合は、勝手に決めずユーザーに確認する。
4. 変更後に、古い用語やパスが残っていないか再度 `rg` で確認する。
5. 見つけた食い違いと、直したもの・未解決のものを最終報告に書く。

## Change Handling

小さな実装変更でも、ユーザー体験や判断ルールに影響する場合はドキュメント更新対象とする。

例:

- 「今日やること」の選定条件を変える。
- InboxからProjectへ移す承認フローを変える。
- 追記先候補のscore計算や確信度判定を変える。
- Task、Note、Scheduleなどのデータ構造を変える。
- 新しい画面、ビュー、入力方法を追加する。
- Markdownタスクファイルとメタ情報の持ち方を変える。
- 人間向けMarkdownとメタ情報をつなぐIDやコメント形式を変える。
