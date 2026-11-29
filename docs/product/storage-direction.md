# 保存形式の方向性: Markdown から JSON へ

状態: 方針は決定、設計・実装は未着手。切り替えるまでは `data/2026h2.md` と `data/2026h2.meta.md` が正本であり、[../spec/data-directory.md](../spec/data-directory.md) が現行仕様。

## 方向性（ユーザー決定 2026-11-29）

- `tasks/` ディレクトリは廃止した。実データの置き場は `data/` に移した（完了）。
- タスクの正本をMarkdownファイルから **JSONファイル** へ移す。
- JSONのデータは **Webビューと外部AIの両方で管理する**。Webビューは閲覧とContext選択に加えてタスクの追加・更新を担当し、外部AI/CLIセッションも同じデータを読み書きする。
- JSONファイルは `data/` に置き、gitにもDockerイメージにも入れない。パスは `task_viewer/paths.py` で解決する。
- Web UIにチャットや自然言語での更新提案を持たせない、という方針は維持する。AIはこれまでどおりWeb UIの外（同じディレクトリで開いたAI/CLIセッション）から操作する。
- **AIはCLI経由で読み書きする**。窓口は既存の `python3 -m task_viewer.context` を拡張するか、同じパッケージ内に追加する。
  - 書き込みは必ずCLIを通す。AIがJSONファイルを直接編集することはしない。
  - 読み取りもCLIを推奨する（選択中のContextや親子関係を整えた形で返せるため）。確認のためにJSONファイルを直接読むことは妨げない。
  - CLIは、AIが扱いやすい入出力（JSON出力、終了コードでの成否）を持つ。

`data/` への移行と `paths.py` への集約は、この方向に進むための準備を兼ねている。

## SQLiteではなくJSONにした理由

最初はSQLiteを検討したが、次の理由でJSONに変えた。

- 個人用のタスクマネージャーで、使う人は1人。データも数十〜数百件と小さく、毎回ファイル全体を読み書きしても問題ない。SQLiteの検索性能や大規模データへの強さは、この規模では使いどころがない。
- 主目的は「AIにどこをフォーカスしているかを伝える」こと（[concept.md](./concept.md)）。JSONならAIも人間も中身をそのまま読める。
- 依存ライブラリが不要で、バックアップはファイルのコピーで済む。
- Windows上のDockerでホストのフォルダを共有する構成では、SQLiteのファイルロックが不安定になりやすく、SQLiteにしても同時書き込みが自動で安全になるとは限らない。
- 読み書きはすべて共通の更新処理を通すので、将来データが増えてSQLiteが必要になっても、差し替えるのはその部分だけで済む。

## 設計の前提（決定事項）

JSONファイルの弱点（同時書き込みで更新が消える、書き込み途中で落ちると壊れる）を、次の仕組みで防ぐ。

1. **書き込みは1か所にまとめる**
   - JSONファイルに書き込むのは、起動中のサーバー（FastAPI）だけにする。
   - CLIの書き込みは、サーバーのAPIを呼んで依頼する。書き手が1プロセスになるので、ファイルロックを使わない。Windows上のDockerで不安定になりやすいロックを避けるためである。
   - サーバーが起動していない場合、CLIの書き込みは失敗させ、`docker compose up task-viewer` で起動するよう案内する。
2. **共通の更新処理**
   - Webビューの操作もCLIからの依頼も、サーバー内の同じPythonの更新処理を通る。
   - 次の処理はその共通部分に1か所だけ実装する。
     - 親子関係の検証
     - `updated` / `completed` の記録
     - 完了時のProject状態更新
3. **壊れない書き方**
   - 一時ファイルに書いてから置き換える。途中で落ちても、ファイルが半分だけ書かれた状態にならない。
   - 置き換える前の版を `.bak` として1つ残す。
4. **衝突の検知**
   - ファイルに版番号（revision）を持たせ、更新のたびに1つ増やす。
   - 更新を依頼するときは、読み込んだ時点の版番号を一緒に送る。サーバー側の版番号と違っていたら、上書きせずにエラーを返す。
5. **形式のバージョン**
   - ファイルにスキーマのバージョン番号を持たせ、後から形式を変えるときの移行に使う。

## 未決事項に対する決定

| 項目 | 決定 |
| --- | --- |
| Markdownとの関係 | 正本はJSONにして、Markdownファイルは不要にする。読み取り用のMarkdown書き出しは、必要になってから足す。 |
| スキーマ | `metadata-design.md` の構成（Projects / Action Items / Reference Items / 親子関係）を、そのままJSONの構造にする。使われていない項目は設計時に整理する。 |
| 既存データの取り込み | 今の `data/2026h2.md` と `.meta.md` から一度だけ変換するスクリプトを作る。期（2026h2など）はファイルで分けず、データの項目として持つ。 |
| 変更履歴 | `context-history.jsonl` と同じように、変更を1行ずつ追記する履歴ファイルを持つ。 |

ファイル名（例: `data/tasks.json`、`data/task-history.jsonl`）は設計時に決め、[../spec/data-directory.md](../spec/data-directory.md) に書く。

## 切り替え時に更新するdocs

JSONを正本にすると、次の前提が変わる。切り替える変更と同じ変更でこれらを更新する。

- [concept.md](./concept.md): 「Markdownはデータと編集の基盤として残す」「Web UIはMarkdownの置き換えではない」。
- [prototype-ideas.md](./prototype-ideas.md): 「視認性が良い `.md` 管理を裏側に持つContext Viewer」、Markdownビュー。
- [../spec/markdown-task-format.md](../spec/markdown-task-format.md) と [../spec/metadata-design.md](../spec/metadata-design.md): 人間向けMarkdownと `.meta.md` の2ファイル構成、HTMLコメントでのID連携。JSONの仕様書に置き換える。
- [../spec/data-directory.md](../spec/data-directory.md): `data/` に置くファイル一覧。
- `AGENTS.md` の Task Context Policy: 「正本は `data/2026h2.md` とメタ情報」。
- Web UIは読み取り中心で、タスクの書き換えを担当しない、という役割分担（[../policies/ui-priority.md](../policies/ui-priority.md)、[../spec/metadata-design.md](../spec/metadata-design.md) の「Keep the Web viewer read-oriented」）。
- Webビューの画面構成。編集操作を足しても、1カラム、Current Contextの示し方、親子関係の見やすさは崩さない（[../design/design-prompt.md](../design/design-prompt.md) でレビューする）。

## 設計

設計案（レビュー待ち）:

- [../spec/task-store.md](../spec/task-store.md): JSONの構造、不変条件、更新の規則、保存の手順、Markdownからの変換。
- [../spec/task-api.md](../spec/task-api.md): 更新API。`ETag` / `If-Match` による衝突検知と、操作の一覧。
- [../spec/task-cli.md](../spec/task-cli.md): AI用のCLI。コマンド、終了コード、選択中のContextに追加する `--in-context`。

## 設計で残っている未決事項

1. **Webビューの「Markdown」画面**: Markdownを正本でなくすと、保存元を確認する画面の中身がなくなる。廃止するか、JSONを読み取り専用で表示する画面に変えるか。
2. **Projectの自動クローズ**: 行動が必要なItemが無くなったらProjectを自動で `closed` にする今の規則を引き継ぐか。引き継ぐと、最後のタスクを完了した瞬間にProjectが閉じる。
3. **期（2026h2など）の扱い**: 変換時に、全Itemに期を記録するか、Projectに持たせるか、記録しないか。
4. **Webビューでの編集の範囲（最初の版）**: どの操作から入れるか。候補は、チェックで完了・再開、選択中のContextへの追加、タイトルと期限の変更。

## 進め方

1. JSONの構造、更新API、CLIのコマンドを設計する。（設計案作成済み、レビュー待ち）
2. 共通の更新処理（`task_viewer/store.py`）とテストを作る。テストは `tests/` に置き、pytestをコンテナで実行する。
3. 更新API（`task_viewer/api.py`）とCLI（`task_viewer/tasks.py`）を作る。実環境で、ホストと共有した `data/` へのファイル置き換えが正しく動くかを確認する。
4. 変換スクリプト（`task_viewer/import_markdown.py`）を作り、Markdownから変換した結果が現行の表示と一致することを確認する。
5. 正本を切り替え、`/api/task-state` と `python3 -m task_viewer.context` をJSONから読むようにする。上の「切り替え時に更新するdocs」を更新する。
6. Webビューに編集操作を足す。[../design/design-prompt.md](../design/design-prompt.md) でレビューする。
