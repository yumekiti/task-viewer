# 保存形式の方向性: Markdown から SQLite へ（JSON は書き出し）

状態: 方針は決定、設計案はレビュー待ち、実装は未着手。切り替えるまでは `data/2026h2.md` と `data/2026h2.meta.md` が正本であり、[../spec/data-directory.md](../spec/data-directory.md) が現行仕様。

## 方向性（ユーザー決定 2026-11-29）

- `tasks/` ディレクトリは廃止した。実データの置き場は `data/` に移した（完了）。
- タスクの正本をMarkdownファイルから **SQLite** へ移す。
- **JSONは書き出し（エクスポート）用**とする。人間やAIが中身を確認したり、バックアップしたりするために使い、正本にはしない。SQLiteもJSONも参照はできる。
- データは **Webビューと外部AIの両方で管理する**。Webビューは閲覧とContext選択に加えてタスクの追加・更新を担当し、外部AI/CLIセッションも同じデータを読み書きする。
- DBファイルもJSONの書き出しも `data/` に置き、gitにもDockerイメージにも入れない。パスは `task_viewer/paths.py` で解決する。
- Web UIにチャットや自然言語での更新提案を持たせない、という方針は維持する。AIはこれまでどおりWeb UIの外（同じディレクトリで開いたAI/CLIセッション）から操作する。
- **AIはCLI経由で読み書きする**。窓口は既存の `python3 -m task_viewer.context` を拡張するか、同じパッケージ内に追加する。
  - AIはDBを直接開かず、SQLも書かない。書き出されたJSONを確認のために直接読むことは妨げない。
  - CLIは、AIが扱いやすい入出力（JSON出力、終了コードでの成否）を持つ。

## 決定の経緯

1. 最初にSQLiteを検討した。
2. 個人用でデータが小さく、AIも人間も読みやすいことを重視して、一度JSONを正本にする案に変えた。
3. 最終的に、正本はSQLite、JSONは書き出しという形に決めた。理由は次のとおり。
   - SQLiteなら、トランザクションと制約（外部キー、値のチェック）で整合性をDB側でも守れる。
   - 読みやすさは、更新のたびにJSONを書き出すことで補える。結局、参照はどちらからでもできる。
   - SQLiteは標準ライブラリだけで使え、依存が増えない。

懸念していた「Windowsホストと共有したフォルダでのSQLiteのロック」は、DBを開くプロセスをサーバー1つにすることで避ける（[../spec/task-store.md](../spec/task-store.md) の SQLite settings）。

## 設計の前提（決定事項）

1. **DBを開くのはサーバーだけ**: CLIの読み書きもサーバーのAPIに頼む。プロセスが1つなので、共有フォルダで信頼できないプロセス間のファイルロックに頼らない。WALは使わず、通常のジャーナルモードにする。
2. **サーバーが起動していないとき**: CLIは失敗し、`docker compose up -d task-viewer` で起動するよう案内する。書き手を1つにする代わりに付く制約である。
3. **共通の更新処理**: Webビューの操作もCLIからの依頼も、サーバー内の同じ更新処理を通る。次の処理はそこに1か所だけ実装する。
   - 親子関係の検証
   - `updated` / `completed` の記録
   - 完了時のProject状態更新
4. **衝突の検知**: DB全体の版番号（revision）を持ち、更新のたびに1増やす。読んだ後に他から更新されていたら、上書きせずにエラーにする（HTTPの `ETag` / `If-Match`）。
5. **形式のバージョン**: `PRAGMA user_version` でスキーマのバージョンを持ち、形式を変えるときの移行に使う。
6. **書き出し**: 更新が成功するたびに `data/tasks.json` を書き直す。一時ファイルに書いてから置き換えるので、半分だけ書かれたJSONを読むことはない。

## 未決事項に対する決定

| 項目 | 決定 |
| --- | --- |
| Markdownとの関係 | 正本はSQLiteにして、Markdownファイルは不要にする。読みやすさは書き出したJSONで補う。 |
| スキーマ | `metadata-design.md` の構成（Projects / Action Items / Reference Items / 親子関係）を土台にテーブル化する。Action ItemsとReference Itemsは1つの `items` テーブルにまとめる。 |
| 既存データの取り込み | 今の `data/2026h2.md` と `.meta.md` から一度だけ変換するスクリプトを作る。 |
| 変更履歴 | DBの `history` テーブルに、更新ごとに適用した操作を記録する。 |
| バックアップ | 更新のたびに書き出す `data/tasks.json` と、CLIの `export` で取る。 |

## 切り替え時に更新するdocs

SQLiteを正本にすると、次の前提が変わる。切り替える変更と同じ変更でこれらを更新する。

- [concept.md](./concept.md): 「Markdownはデータと編集の基盤として残す」「Web UIはMarkdownの置き換えではない」。
- [prototype-ideas.md](./prototype-ideas.md): 「視認性が良い `.md` 管理を裏側に持つContext Viewer」、Markdownビュー。
- [../spec/markdown-task-format.md](../spec/markdown-task-format.md) と [../spec/metadata-design.md](../spec/metadata-design.md): 人間向けMarkdownと `.meta.md` の2ファイル構成、HTMLコメントでのID連携。[../spec/task-store.md](../spec/task-store.md) に置き換える。
- [../spec/data-directory.md](../spec/data-directory.md): `data/` に置くファイル一覧。
- `AGENTS.md` の Task Context Policy: 「正本は `data/2026h2.md` とメタ情報」。
- Web UIは読み取り中心で、タスクの書き換えを担当しない、という役割分担（[../policies/ui-priority.md](../policies/ui-priority.md)、[../spec/metadata-design.md](../spec/metadata-design.md) の「Keep the Web viewer read-oriented」）。
- Webビューの画面構成。編集操作を足しても、1カラム、Current Contextの示し方、親子関係の見やすさは崩さない（[../design/design-prompt.md](../design/design-prompt.md) でレビューする）。

## 設計

設計案（レビュー待ち）:

- [../spec/task-store.md](../spec/task-store.md): SQLiteの設定とスキーマ、不変条件、更新の規則、書き込みの手順、JSONの書き出し形式、Markdownからの変換。
- [../spec/task-api.md](../spec/task-api.md): 更新API。`ETag` / `If-Match` による衝突検知と、操作の一覧。
- [../spec/task-cli.md](../spec/task-cli.md): AI用のCLI。コマンド、終了コード、選択中のContextに追加する `--in-context`、`export`。

## 設計で残っている未決事項

1. **Webビューの「Markdown」画面**: Markdownを正本でなくすと、保存元を確認する画面の中身がなくなる。廃止するか、書き出したJSONを読み取り専用で表示する画面に変えるか。
2. **Projectの自動クローズ**: 行動が必要なItemが無くなったらProjectを自動で `closed` にする今の規則を引き継ぐか。引き継ぐと、最後のタスクを完了した瞬間にProjectが閉じる。
3. **期（2026h2など）の扱い**: 変換時に、全Itemに期を記録するか、Projectに持たせるか、記録しないか。
4. **Webビューでの編集の範囲（最初の版）**: どの操作から入れるか。候補は、チェックで完了・再開、選択中のContextへの追加、タイトルと期限の変更。

## 進め方

1. SQLiteのスキーマ、更新API、CLIのコマンドを設計する。（設計案作成済み、レビュー待ち）
2. 共通の更新処理（`task_viewer/store.py`）とテストを作る。テストは `tests/` に置き、pytestをコンテナで実行する。
3. 更新API（`task_viewer/api.py`）とCLI（`task_viewer/tasks.py`）を作る。実環境で、ホストと共有した `data/` でSQLiteとJSONの書き出しが正しく動くかを確認する。
4. 変換スクリプト（`task_viewer/import_markdown.py`）を作り、Markdownから変換した結果が現行の表示と一致することを確認する。
5. 正本を切り替え、`/api/task-state` と `python3 -m task_viewer.context` をDBから読むようにする。上の「切り替え時に更新するdocs」を更新する。
6. Webビューに編集操作を足す。[../design/design-prompt.md](../design/design-prompt.md) でレビューする。
