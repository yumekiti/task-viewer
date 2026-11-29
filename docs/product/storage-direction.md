# 保存形式の方向性: Markdown から SQLite へ

状態: 方向性は決定、設計・実装は未着手。切り替えるまでは `data/2026h2.md` と `data/2026h2.meta.md` が正本であり、[../spec/data-directory.md](../spec/data-directory.md) が現行仕様。

## 方向性（ユーザー決定 2026-11-29）

- `tasks/` ディレクトリは廃止した。実データの置き場は `data/` に移した（完了）。
- タスクの正本をMarkdownファイルからSQLiteへ移す。
- SQLiteのデータは **Webビューと外部AIの両方で管理する**。Webビューは閲覧とContext選択に加えてタスクの追加・更新を担当し、外部AI/CLIセッションも同じDBを読み書きする。
- DBファイルは `data/` に置き、gitにもDockerイメージにも入れない。パスは `task_viewer/paths.py` で解決する。
- Web UIにチャットや自然言語での更新提案を持たせない、という方針は維持する。AIはこれまでどおりWeb UIの外（同じディレクトリで開いたAI/CLIセッション）から操作する。
- **AIはCLI経由でDBを読み書きする**（ユーザー決定 2026-11-29）。AIがSQLやDBファイルを直接操作することはしない。窓口は既存の `python3 -m task_viewer.context` を拡張するか、同じパッケージ内に追加する。
  - CLIとWebビューのAPIは、同じPythonの更新処理を共有する。次の処理は、どちらから更新しても同じ規則が適用されるよう、その共有部分に1か所だけ実装する。
    - 親子関係の検証
    - `updated` / `completed` の記録
    - 完了時のProject状態更新
  - CLIは、AIが扱いやすい入出力（JSON出力、終了コードでの成否）を持つ。

`data/` への移行と `paths.py` への集約は、この方向に進むための準備を兼ねている。保存形式を変えても、置き場所とパス解決の仕組みはそのまま使える。

## 現在の前提との衝突

SQLiteを正本にすると、次の前提を変える必要がある。採用を決めた時点で、これらのdocsを同じ変更で更新する。

- [concept.md](./concept.md): 「Markdownはデータと編集の基盤として残す」「Web UIはMarkdownの置き換えではない」。
- [prototype-ideas.md](./prototype-ideas.md): 「視認性が良い `.md` 管理を裏側に持つContext Viewer」。
- [../spec/markdown-task-format.md](../spec/markdown-task-format.md) と [../spec/metadata-design.md](../spec/metadata-design.md): 人間向けMarkdownと `.meta.md` の2ファイル構成、HTMLコメントでのID連携。
- `AGENTS.md` の Task Context Policy: 「正本は `data/2026h2.md` とメタ情報」。
- Web UIは読み取り中心で、タスクの書き換えを担当しない、という役割分担（[../policies/ui-priority.md](../policies/ui-priority.md)、[../spec/metadata-design.md](../spec/metadata-design.md) の「Keep the Web viewer read-oriented」）。Webビューで編集するため、この前提は変わる。
- Webビューの画面構成。編集操作を足しても、1カラム、Current Contextの示し方、親子関係の見やすさは崩さない（[../design/design-prompt.md](../design/design-prompt.md) でレビューする）。

## 決める必要があること

1. **Markdownとの関係**: Markdownを完全にやめるのか、AIや人間が読みやすいように読み取り用のMarkdownを書き出すのか。
2. **同時更新**: WebビューとAIが同じ行を同時に更新したときにどうするか（最後の更新を優先する、更新日時で衝突を検知する、など）。
3. **スキーマ**: Project、Action item、Reference item、親子関係、Context履歴を、`metadata-design.md` の表構成のままテーブル化するか、見直すか。
4. **既存データの移行**: `data/2026h2.md` と `.meta.md` からDBへ一度だけ取り込むスクリプトを作るか。期（2026h2など）ごとのファイル分割をどう扱うか。
5. **履歴と復元**: Markdownは差分を目で追えたが、DBは中身が見えにくい。変更履歴、バックアップ、エクスポートをどうするか。

決定済み: AIの読み書きの窓口はCLI（上の「方向性」を参照）。

## 進め方

1. 上の未決事項をユーザーと決める。
2. 決定内容に合わせてスキーマと読み書きの窓口を設計する。設計前に公開情報を調査する（[../policies/research.md](../policies/research.md)）。
3. 移行スクリプトを作り、Markdownから取り込んだ結果が現行の表示と一致することを確認する。
4. 正本を切り替え、上の「現在の前提との衝突」に挙げたdocsを更新する。
