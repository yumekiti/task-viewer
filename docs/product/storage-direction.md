# 保存形式の方向性: Markdown から SQLite へ

状態: 正本はSQLiteに切り替え済み（2026-11-29）。Webビューの完了・再開と、選択中の場所への追加も実装済み（2026-11-29）。現行の仕様は [../spec/task-store.md](../spec/task-store.md)、[../spec/task-api.md](../spec/task-api.md)、[../spec/task-cli.md](../spec/task-cli.md)、[../spec/data-directory.md](../spec/data-directory.md)。

## 方向性（ユーザー決定 2026-11-29）

- `tasks/` ディレクトリは廃止した。実データの置き場は `data/` に移した（完了）。
- タスクの正本をMarkdownファイルから **SQLite** へ移す。
- **JSONは普段の運用では使わない**。必要なときにエクスポートできるようにするだけで、正本にはしない。
- データは **Webビューと外部AIの両方で管理する**。Webビューは閲覧とContext選択に加えてタスクの追加・更新を担当し、外部AI/CLIセッションも同じデータを読み書きする。
- DBファイルは `data/` に置き、gitにもDockerイメージにも入れない。パスは `api/paths.py` で解決する。
- Web UIにチャットや自然言語での更新提案を持たせない、という方針は維持する。AIはこれまでどおりWeb UIの外（同じディレクトリで開いたAI/CLIセッション）から操作する。
- **AIはCLI経由で読み書きする**。窓口は既存の `python3 -m api.context` を拡張するか、同じパッケージ内に追加する。
  - AIはDBを直接開かず、SQLも書かない。中身をまとめて確認したいときはCLIの `export` を使う。
  - CLIは、AIが扱いやすい入出力（JSON出力、終了コードでの成否）を持つ。

## 決定の経緯

1. 最初にSQLiteを検討した。
2. 個人用でデータが小さく、AIも人間も読みやすいことを重視して、一度JSONを正本にする案に変えた。
3. 最終的に、正本はSQLiteにし、JSONは必要なときにエクスポートできるだけにした。理由は次のとおり。
   - SQLiteなら、トランザクションと制約（外部キー、値のチェック）で整合性をDB側でも守れる。
   - 中身を読みやすい形で見たいときは、JSONにエクスポートすればよい。参照はどちらの形でもできる。
   - SQLiteは標準ライブラリだけで使え、依存が増えない。

懸念していた「Windowsホストと共有したフォルダでのSQLiteのロック」は、DBを開くプロセスをサーバー1つにすることで避ける（[../spec/task-store.md](../spec/task-store.md) の SQLite settings）。

## 設計の前提（決定事項）

1. **DBを開くのはサーバーだけ**: CLIの読み書きもサーバーのAPIに頼む。プロセスが1つなので、共有フォルダで信頼できないプロセス間のファイルロックに頼らない。WALは使わず、通常のジャーナルモードにする。
2. **サーバーが起動していないとき**: CLIは失敗し、`docker compose up -d api` で起動するよう案内する。書き手を1つにする代わりに付く制約である。
3. **共通の更新処理**: Webビューの操作もCLIからの依頼も、サーバー内の同じ更新処理を通る。次の処理はそこに1か所だけ実装する。
   - 親子関係の検証
   - `updated` / `completed` の記録
   - 完了時のProject状態更新
4. **衝突の検知**: DB全体の版番号（revision）を持ち、更新のたびに1増やす。読んだ後に他から更新されていたら、上書きせずにエラーにする（HTTPの `ETag` / `If-Match`）。
5. **形式のバージョン**: `PRAGMA user_version` でスキーマのバージョンを持ち、形式を変えるときの移行に使う。
6. **エクスポート**: CLIの `export` で、必要なときだけJSONに書き出す。自動では書き出さない。

## 未決事項に対する決定

| 項目 | 決定 |
| --- | --- |
| Markdownとの関係 | 正本はSQLiteにして、Markdownファイルは不要にする。中身の確認はWebビューとCLIで行い、まとめて見たいときはJSONにエクスポートする。 |
| スキーマ | `metadata-design.md` の構成（Projects / Action Items / Reference Items / 親子関係）を土台にテーブル化する。Action ItemsとReference Itemsは1つの `items` テーブルにまとめる。 |
| 既存データの取り込み | 今の `data/2026h2.md` と `.meta.md` から一度だけ変換するスクリプトを作る。 |
| 変更履歴 | DBの `history` テーブルに、更新ごとに適用した操作を記録する。 |
| バックアップ | CLIの `backup` で、サーバーを止めずに `data/backups/` に複写する（SQLiteのオンラインバックアップ）。中身を読みやすい形で残したいときは `export` でJSONに書き出す。 |

## 切り替えで更新したdocs

SQLiteを正本にしたことで次の前提が変わり、切り替えと同じ変更で更新した。最後の2項目（Web UIの役割分担と画面構成）は、完了・再開を入れたときに [../policies/ui-priority.md](../policies/ui-priority.md) と [../spec/current-context.md](../spec/current-context.md) で更新した。

- [concept.md](./concept.md): 「Markdownはデータと編集の基盤として残す」「Web UIはMarkdownの置き換えではない」。
- [prototype-ideas.md](./prototype-ideas.md): 「視認性が良い `.md` 管理を裏側に持つContext Viewer」、Markdownビュー。
- [../spec/markdown-task-format.md](../spec/markdown-task-format.md) と [../spec/metadata-design.md](../spec/metadata-design.md): 人間向けMarkdownと `.meta.md` の2ファイル構成、HTMLコメントでのID連携。[../spec/task-store.md](../spec/task-store.md) に置き換える。
- [../spec/data-directory.md](../spec/data-directory.md): `data/` に置くファイル一覧。
- `AGENTS.md` の Task Context Policy: 「正本は `data/2026h2.md` とメタ情報」。
- Web UIは読み取り中心で、タスクの書き換えを担当しない、という役割分担（[../policies/ui-priority.md](../policies/ui-priority.md)、[../spec/metadata-design.md](../spec/metadata-design.md) の「Keep the Web viewer read-oriented」）。
- Webビューの画面構成。編集操作を足しても、レイアウト（[../policies/ui-priority.md](../policies/ui-priority.md)）、Current Contextの示し方、親子関係の見やすさは崩さない（[../design/design-prompt.md](../design/design-prompt.md) でレビューする）。

## 設計（実装済み）

仕様:

- [../spec/task-store.md](../spec/task-store.md): SQLiteの設定とスキーマ、不変条件、更新の規則、書き込みの手順、JSONのエクスポート形式、Markdownからの変換。
- [../spec/task-api.md](../spec/task-api.md): 更新API。`ETag` / `If-Match` による衝突検知と、操作の一覧。
- [../spec/task-cli.md](../spec/task-cli.md): AI用のCLI。コマンド、終了コード、選択中のContextに追加する `--in-context`、`export`。

## 設計の追加決定（ユーザー決定 2026-11-29）

1. **Webビューの「Markdown」画面**: 廃止し、Tasks画面だけにする。正本をSQLiteに切り替えるときに消す。
2. **Projectのクローズ**: 自動では閉じない。閉じるのは手動の操作（Projectの `status` を `closed` にする）だけ。
3. **期（2026h2など）**: Projectの `period` に持たせる。
4. **Webビューでの編集の範囲（最初の版）**: 完了・再開する操作（チェックボックスはAIに伝える選択に使うので、完了は左側の状態ラベルを押す形にする）と、選択中のContextへの追加。タイトルや期限の変更は次の段階。

## 進め方

1. SQLiteのスキーマ、更新API、CLIのコマンドを設計する。（完了）
2. 共通の更新処理（`api/store.py`）とテストを作る。テストは `tests/` に置き、pytestをコンテナで実行する。（完了。2026-12-02 に自動テストは外した。[../policies/testing.md](../policies/testing.md)）
3. 更新API（`api/main.py`）とCLI（`api/tasks.py`）を作る。実環境で、ホストと共有した `data/` でSQLiteが正しく動くかを確認する。（完了）
4. 変換スクリプト（`api/import_markdown.py`）を作り、Markdownから変換した結果が現行の表示と一致することを確認する。（完了）
5. 正本を切り替え、`/api/task-state` と `python3 -m api.context` をDBから読むようにする。選択中のContextが作り直したIDを指していれば付け替える。Webビューの「Markdown」画面と `/api/task-markdown` を廃止する。上の「切り替え時に更新するdocs」を更新する。（完了。16 Project・未完了23・完了12・メモ97を取り込み、取り込み後も今の画面と一致することを確認した。IDの作り直し104件、`.meta.md` から補った期限1件）
6. Webビューに編集操作を足す。[../design/design-prompt.md](../design/design-prompt.md) でレビューする。（完了。完了・再開と、選択中の場所への追加を実装した 2026-11-29）
