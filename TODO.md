# TODO

完成度を上げるための作業リスト。上から順に1項目ずつ「実装 → 確認 → docs更新 → コミット → ここにチェック」を繰り返す。このファイルの使い方は [docs/policies/todo-list.md](docs/policies/todo-list.md) に従う。

- 画面確認は、サンプルデータだけを入れた使い捨てサーバー（ポート4174、`TASK_DATA_DIR=/tmp/sbx`）で行い、実データ（`data/tasks.db`）は変えない。
- UIの変更は `docs/design/design-prompt.md` の観点で見直してから完了にする。
- 画面を変えたら `docker compose exec viewer npm run check` で型とlintを確かめる（ビルドは無い）。
- 決めた仕様は `docs/` に書く（このファイルは作業の進み具合だけを持つ）。

## 第2弾（2026-11-29 追加）

## 第3弾: 画面を `viewer/`（Vite + React）で作り直す（2026-12-01 追加）

（すべて完了。完了した項目へ移した）

## 第4弾: 既存のタスク管理ツールに合わせて看板を整える（2026-12-02 追加、/loop で1項目ずつ）

調べた製品: Trello、Linear、Jira、GitHub Projects（docs/policies/research.md）。守る決定: タブで幅を変えない、列を伸縮させない、近いものは右・Project一覧は左、完了にチェックボックスを使わない。

- [ ] **23. 列の見出しから列を畳めるようにする**: Jira・Linear は列を手で畳める（Linear は空の列を隠す設定も持つ）。自動では伸縮させず、利用者が畳んだ列だけを細い帯にする（ドロップ先としては残す）。畳んだ状態はブラウザに保存する。
- [ ] **24. 左右の列を畳めるようにする**: Linear（`[` キー）・Jira はサイドバーを畳める。看板を広く使いたいときに、Project一覧と近いものを手で畳めるようにする（タブを切り替えても同じ状態のまま）。
- [ ] **25. 見直し**: design-prompt.md の観点で看板とツリーを見直し、残った差を直すか記録する。
- [ ] **26. 1440px未満の看板の横スクロール**: 1440px未満ではページごと縦にスクロールするので、看板の横スクロールバーが長い列の一番下にしか出ない（22で見つけた）。Shift+ホイール以外でも横に動かせるようにするか、この幅でも高さを収める方法を考える。

## 完了した項目

（チェックを付けた項目は、コミットのIDと一緒にここへ移す）
- [x] **22. 列の見出しを常に見えるようにする**（1bb62f3）: 1440px以上では看板を画面の高さに収め、看板の中で縦にスクロールし、列の見出しを上端に残す（Trello・Linear・Jira と同じ）。看板の上端を測って高さを決め、ページ自体はスクロールさせない。1440px未満は近いものがタブの上にあり高さが300px程度しか取れないため、ページごとスクロールのまま。2744・1920・1440・1439・1024・375pxで確認。

- [x] **1. 状態に「着手中（`doing`）」を追加する**（d06913d）: ストアに `doing` を追加し、画面とContextのツリーに `kind`・`status`・`completed` を含めた。CLIの `list` は既定以外の状態を表示する。
- [x] **2. 看板タブを追加する**（fb510ef）: Tasks / 看板のタブ（URLの `#tasks` / `#board`、矢印キー対応）。5列、カードに経路・子の数・期限・選択チェックボックス。看板表示中はページ幅を広げ、Open/All/Done/Notes を隠す。仕様は `docs/spec/board.md`。見直しで、`hidden` 属性がTailwindの `grid` に負ける不具合、単語の途中での改行、完了タスクの期限が赤く出る問題、CSSのキャッシュが更新されない問題も直した。
- [x] **3. 看板でカードを移動する**（79f2539）: ドラッグ&ドロップと、各カードの「移動先」セレクト（キーボード・タッチ用）で状態を変える。`If-Match` 付きで送り、衝突時は上書きしない。「元に戻す」付き。操作方法を看板の上に表示。仕様は `docs/spec/board.md` の「カードの移動」。
- [x] **4. AIの変更を画面に反映する**（05637cf）: `GET /api/revision` を追加し、画面は5秒ごととタブ復帰時に確かめて読み直す。フォーカスを元の操作対象に戻す。自分の書き込み中・ドラッグ中・セレクト操作中・追加フォーム入力中は待つ。
- [x] **5. タスクが変わったら `data/current-context.md` も作り直す**（315d0b2）: タスクの更新APIと取り込みAPIの成功後に、サーバーがスナップショットを作り直す。失敗しても更新は取り消さない。
- [x] **6. Tasks画面で状態が分かるようにする**（45eb392）: 状態ラベルに着手中・待ち・ブロック・委任・確認・クローズを名前で出し、待ち系は警告色にした。AI向けの出力（`--prompt`、スナップショット）も `[doing]`・`[blocked]` のように状態名を出す。
- [x] **7. タイトル・期限・状態を画面で編集する**（ccaccda）: 各行・各カードの「編集」から `<dialog>` で編集・削除。削除は「元に戻す」で同じIDと位置に作り直す。子があれば削除を無効にして理由を表示。仕様は `docs/spec/editing.md`。
- [x] **8. 空の状態とエラーの状態**（0581d25）: DBが空のときの始め方の案内、タスクの無いProjectの表示、絞り込み0件の解除ボタン、読み込み失敗と接続切れの表示と自動復帰。見直しで、空のDBからCLIでProjectを作れない問題（Workspaceが作れない）が見つかったので、`add-project` が無いWorkspaceを同時に作るようにした。
- [x] **9. Projectの追加とクローズを画面で行う**（2f61e0b）: 「＋ Project」で追加（新しいWorkspaceも可）、見出しの「Projectを編集」でタイトル・状態・期・Workspaceの変更、クローズ、空のProjectの削除。どれも「元に戻す」付き。ストアに `delete_project`、CLIに `update-project` / `delete-project` を追加。見直しで、サンプル取り込み時の期が `2026h2.example` になる問題を直した。
- [x] **10. 見直しと修正**（d93af4c）: 375px幅で横のはみ出しが無いこと、主要な操作にキーボードのフォーカス表示があることを確認。直したのは、期限切れが赤色だけで伝わっていたこと（「期限切れ」と書くようにした）、状態ラベルの押せる範囲が20pxしかなかったこと、ツリーのタイトルが単語の途中で折り返していたこと。決まりは `docs/policies/ui-priority.md` に記録。
- [x] **11. docs と README の整合**（f5087fa）: `AGENTS.md` の参照docs一覧と、docsポリシーの「主な正本」を今の仕様（task-store / task-api / task-cli / current-context / board / editing）に合わせた。旧Markdown仕様の古い作業メモに切り替え済みと明記。README に画面でできることの節を追加。docs内の相対リンクと `AGENTS.md` のパスがすべて実在することを確認。
- [x] **12. 画面の自動テストを足す**（4876bff）: Playwrightのブラウザテスト9件を `e2e/` に追加し、`docker compose run --rm --build e2e` で実行できるようにした（各テストが専用サーバーとサンプルデータを立てる）。UIを変えたら通すことを `ui-priority.md` と `AGENTS.md` に記録。古くなっていた `AGENTS.md` のコマンド一覧も実際のコマンドに直した。
- [x] **13. 変更履歴を見られるようにする**（0049dc7）: `GET /api/tasks/history` と CLIの `history` を追加。誰が（web / cli / import）いつ何を変えたかを新しい順に出す。AIが作業前に確かめるよう `AGENTS.md` に記載。画面には常設していない。
- [x] **14. DBのバックアップを取れるようにする**（bf61dda）: SQLiteのオンラインバックアップで `data/backups/` に日時付きで複写し、新しいものからN件だけ残す。`POST /api/tasks/backup` と CLIの `backup`。Windowsと共有した `data/` 上でも、複写が整合性チェックを通ることを確認。戻し方は `task-store.md` に記載。
- [x] **15. 近いもの（Today Queue）からも完了・編集できるようにする**（3184b4d）: 近いものの各行に状態ラベル（完了・再開）と編集ボタンを追加。完了した行は絞り込みを変えるまでその場に残し、行がずれないようにした。ブラウザテストを2件追加（同じタスクのボタンがツリーと近いものの両方に出るようになったため、既存テストの指定をツリーに絞った）。
- [x] **16. 着手中の数が多すぎるときに知らせる**（6468de9）: 看板の着手中が4件以上になったら、列の見出しの下に文章で知らせる（移動は止めない）。ブラウザテストを追加。
- [x] **17. 構想メモ（concept.md）の古いMVP一覧を直す**（3e5e10c）: 「MVPで必要なもの」を「役割分担」（アプリが持つもの / 外部AIの役割）に書き直した。追記先の提案と今日の相談の節、`append-routing.md` から、アプリに無いInbox・ピン留め・Markdownの `- [ ]` を外した。
- [x] **18. ビルドの土台**（b47d34b）: `viewer/` に Tailwind CSS v4（`@tailwindcss/vite`）、Phosphor Icons（`@phosphor-icons/react`）、Noto Sans JP（`@fontsource`、woff2だけを参照）を入れ、`base: /task-viewer/` でビルド先を `task_viewer/static/` にした。Composeの `assets` を `viewer`（lint + ビルド）と `viewer-dev`（Viteの開発サーバー、ポート5173）に置き換えた。ハッシュ付きのファイル名になったので `?v=` の手作業は不要。
- [x] **19. 画面をReactに移す**（b47d34b）: `app.mjs` の動きをすべてReactのコンポーネントに移した（状態と操作は `viewer/src/model.ts`）。ブラウザテストが使うID・クラス・data属性は保ったまま、既存17件が通る。CDNを使わずアイコンとフォントが出ることのテストを1件追加。移すときに、選択の保存に失敗したら知らせる、完了後のフォーカスを押した場所（近いもの / ツリー）に戻す、検索欄に `aria-label`、絞り込みボタンに `aria-pressed` を足した。
- [x] **20. 古い実装の片付けとdocs**（b47d34b）: 古い `app.mjs`・`index.html`・`tailwind.config.cjs`・`styles/`・`package.json` と手で複写していたアイコン・フォントを消した。README（「Viewer development」）、AGENTS.md、`docs/architecture/overview.md`、`docs/product/prototype-ideas.md`、`docs/spec/markdown-task-format.md` のパスとコマンドを直した。Viteの雛形の不要なファイル（ロゴ、`App.css`、`public/`、雛形のREADME）も消した。
- [x] **21. 画面とAPIを別のコンテナにする**（76effce）: 画面は `viewer`（Viteが常に配信、ポート5173、`/api` を中継）、APIは `api`（FastAPI、ポート4173。旧サービス名 `task-viewer`）。ビルドと生成物のコミットをやめ、FastAPIの静的配信を外した（`/` は画面へ転送）。Pythonパッケージも `task_viewer/` から `api/`（`api.py` は `main.py`）に改名し、AIが使うコマンドを `docker compose exec api python3 -m api.*` にそろえた（AGENTS.md・README・docs・CLIの案内・画面の案内・テスト）。型とlintは `docker compose exec viewer npm run check`。ブラウザテストは1つのViteを立て、テストごとのAPIサーバーに中継する形にした。
