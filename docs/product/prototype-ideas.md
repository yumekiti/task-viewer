# タスク管理ツール試作案

## 目的

現在の管理方法は、タスク、予定、進捗メモ、リンク、調査メモが同じ場所に混ざっている。この柔軟さは残しつつ、追記先を迷わないことと、AIに「今日やること」を聞けることを重視する。

現在の軸は、SQLite（`data/tasks.db`）を正本にしたContext Viewer。Web UIはチャットを持たず、タスク関係の閲覧、検索、現在参照中のProject/Item選択に集中する。チャットやAI判断は、このディレクトリで開いた外部AI/CLIセッション側へ分離する。

## 案A: Context First

大項目とProjectを中心に見る案。ユーザーは「corp-nw」「corp-mail」などのWorkspaceを選び、その中のProjectに日付つきEntryを積む。

向いていること:

- 既存のWikiまとめに近い。
- タスク以外のメモやチップスを自然に置ける。
- 「この話、どこに追記するんだっけ」を減らせる。

## 案B: AI Inbox

雑な入力をまずInboxに入れ、AIが既存Projectへの追記か新規Project作成かを提案する案。

向いていること:

- チャット形式で入力できる。
- 似たページやファイルの増殖を抑えられる。
- メモからタスク、予定、ノートを分けられる。

重要なのは、曖昧な入力を自動確定しないこと。「ドキュメント書くタスクを追加して」のように追記先が不足している場合は、候補を複数出してユーザーに選ばせる。選択結果は次回以降の推定材料にする。

## 案C: Today Coach

`- [ ]` の未完了タスクのうち、期限や予定日が書かれているものを見て「今日やる候補」を返す案。確定リストではなく、相談可能な提案として扱う。

向いていること:

- 朝に「今日なにやる？」と聞ける。
- 期限や予定日が近いものを見られる。
- タスク管理ではなく行動相談に寄せられる。

## 今回のプロトタイプ

Webビューは `viewer/`（Vite + React）で作り、`viewer` コンテナのViteが配信する。APIは `api` コンテナのFastAPIが受け持つ。未完了タスクはWeb側で強調表示する。

このビューは「Tasks」「看板」「カレンダー」「表」の4つのタブを持つ（看板は [../spec/board.md](../spec/board.md)、カレンダーは [../spec/calendar.md](../spec/calendar.md)、表は [../spec/table.md](../spec/table.md)）。FastAPIがSQLite（`data/tasks.db`）からタスクを読み、Web UIへタスクツリー、現在Context、今日候補を返す。外部AI/CLIセッションは `data/current-context.md`、`data/current-context.json`、`python3 -m api.context --prompt` から同じ選択状態を読み、`python3 -m api.tasks` でタスクを読み書きする。チャットや更新判断はAI/CLIセッション側が担当する。

画面はReactのコンポーネントで組み、UIはTailwind CSS、アイコンはPhosphor Iconsを使う（2026-12-01 ユーザー指示で、素のJavaScript（`app.mjs`）からReactに移した。構成は [../architecture/overview.md](../architecture/overview.md)）。タスクは `api/store.py` から読み、`api/model.py` でツリーにして、FastAPIの `/api/task-state` からUIへ渡す。

サービスとして起動する場合は `compose.yaml` の `api` と `viewer` を使う（`docker compose up -d`）。ローカルに直接HTTPサーバーや依存パッケージを入れない。

## UI/UX方針

このプロジェクトのUIは、タスクの親子関係と現在のフォーカスを迷わず把握するための作業面として設計する。

- Project/Itemを右端のチェックボックスで選ぶ（複数選択可）と、`data/current-context.json`、`data/current-context.md`、`data/context-history.jsonl` が更新される。
- レイアウトは、広い画面ではどのタブでも左にProject一覧、中央にタブ本体（ツリー・看板・カレンダー・表）、右に近いものの3カラム、スマホでは近いもの、タブの順の1カラム（詳細は [../policies/ui-priority.md](../policies/ui-priority.md)）。Today Queue（UI表示名「近いもの」）は短い常時表示リストとして扱い、左右のカラムにそれ以外のものは置かず、Current Context専用カードも使わない。
- 初期表示は簡素に保つ。選択中Project/Itemは右端のチェックボックスと、ヘッダーの件数表示だけで示し、mode、scope、path、copyなどの補助操作はWeb UIに常設しない。検索と絞り込みは常時表示し、タスク行はバッジや塗りを増やさず、短い状態ラベル、タイトル、親子関係の線だけで読める形を優先する。
- タスクのタイトルや関連情報のリンクはクリック可能に保つ。Current Contextの選択は行全体クリックではなく、項目右端のチェックボックスで行う。
- タイトル先頭の日付と `due` が同じ場合、UIでは日付を1回だけ表示する。状態ラベルや補助表示に日付を出す行では、タイトル側の先頭日付を削って重複を避ける。
- タイトル内のリンク（Markdownのリンク記法）は、作業根拠、申請先、関連Slack/Jira/Wikiへの導線として扱い、UI簡素化や要約のために削除しない。表示を短くしたい場合も、保存するタイトルにはリンクを保持する。
- `Tasks` は主画面として、検索、絞り込み、Project単位の確認に使う。
- UI実装はTailwind CSS、Phosphor Icons、Noto Sans JPを標準とし、別のCSS/UI/icon/font体系を増やさない。CDNから読み込まず、`viewer/` のビルドに同梱する。
- Web UIはチャット入力、回答ログ、更新提案を持たない。自然言語処理は外部AI/CLIセッション側の責務とする。
- `python3 -m api.context`（起動中のコンテナで `docker compose exec api ...`）は現在Context、Task tree由来の選択対象、Today queue、検証警告をCLIセッションへ渡す。短いAI向け出力は `--prompt`、Markdownスナップショット更新は `--write-md`、親子関係の危険検知は `--validate` を使う。
- `Tasks` では Project > Actions > details / related notes / follow-ups > Project notes の親子関係を崩さない。未完了、完了、Project note を同じ重さのカードとして敷き詰めない。
- Project直下のNote（`parent` が空のItem）は Project notes としてまとめる。個別タスクの補足や完了メモは `parent` で親タスクに紐づけ、UIではそのタスク配下の情報として表示する。インデントは選択肢の一つであり、ツリー軸、余白、罫線、見出しの方が読みやすい場合はそちらを優先する。
- 未完了、完了、メモは色・アイコン・フィルタで分ける。

できること:

- 今日候補（近いもの）を見て、そのまま完了・編集する。
- Project単位でEntryを見る。
- Workspace、Project、状態、検索語で絞り込む。
- 中身をまとめて確認したいときは、CLIの `export` でJSONに書き出す（Web UIには元データの表示画面を置かない）。
- 参照中のProject/Itemを選び（複数可）、外部AIが読めるContextとして保存する。
- 「看板」タブで、状態ごとの列にタスクを並べ、ドラッグか「移動先」で状態を変える（[../spec/board.md](../spec/board.md)）。
- 「＋ Project」でProjectを追加し、見出しの「Projectを編集」でクローズや削除をする（[../spec/editing.md](../spec/editing.md)）。
- AI / CLI での変更は、数秒以内に自動で画面に反映される。
- 左側の状態ラベルを押してタスクを完了・再開する。操作後は「元に戻す」で取り消せる。
- 1件だけ選んでいるとき、ヘッダーの「ここに追加」から、その場所にタスクやメモを追加する。操作後は「元に戻す」で取り消せる。
- 各行・各カードの「編集」から、タイトル・状態・期限を変えたり削除したりする（[../spec/editing.md](../spec/editing.md)）。操作後は「元に戻す」で取り消せる。
- 同じディレクトリで開いた外部AI/CLIセッションから現在Context、Task tree、Today queueを読む。

## 追記先解決の方針

自然言語入力からの追記先解決はWeb UIでは扱わず、外部AI/CLIセッション側で次の順に扱う。

1. Project名やWorkspace名が含まれる場合は強い根拠として扱う。
2. Current Contextがある場合は、省略された入力の既定スコープとして扱う。
3. 既存EntryやProject概要に含まれる語彙で候補を並べる。
4. 確信度差が小さい、または全候補の確信度が低い場合は未確定として候補だけ返す。
5. 自然言語からの追記はWeb UIでは実行せず、外部AI/CLIセッションが `python3 -m api.tasks` で明示的に扱う。
