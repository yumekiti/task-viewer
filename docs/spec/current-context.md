# Current context

AIに「今どこにフォーカスしているか」を伝えるための選択状態。主目的（[../product/concept.md](../product/concept.md) の「主目的」）の中心になるデータ。タスクの正本ではなく、正本は `data/tasks.db`（[task-store.md](./task-store.md)）。

## 選び方（Webビュー）

- 各Project / Itemの右端にあるチェックボックスで選ぶ。**複数選べる**（最大20件）。
- チェックボックスの名前は「AIに伝える: <タイトル>」。タスクの完了・未完了を表すものではない。完了・再開は、左側の状態ラベル（`open`、日付、`follow`、`done`）を押して行う。このチェックボックスとは別の操作にして取り違えを防ぐ。
- 選んでいる件数と「すべて解除」を、ヘッダーに1行で表示する。選択中の内容を一覧する専用カードや、行全体のハイライトは置かない。
- 選択中のItemを含むProjectは、区切り線の色で控えめに示す。
- チェックを変えるたびに、選択の一覧全体を `POST /api/context` で保存する。

## File format

`data/current-context.json`（パスは [data-directory.md](./data-directory.md)）。

```json
{
  "version": 2,
  "selections": [
    { "projectId": "ly-grafana", "itemId": "grafana-alert-notification-tuning" },
    { "projectId": "hkt-power", "itemId": "" }
  ],
  "mode": "focus",
  "scope": "item-subtree",
  "updatedAt": "2026-11-29T17:50:14+09:00",
  "source": "task-viewer"
}
```

| フィールド | 意味 |
| --- | --- |
| `selections` | 選択中のProject / Item。並び順は選んだ順。`itemId` が空ならProject全体を選んでいる。同じ組み合わせは1件にまとめ、最大20件。 |
| `mode` | 作業意図。`focus`、`review`、`append`、`plan`、`handoff`。 |
| `scope` | 参照範囲。`project`、`item`、`item-subtree`。全選択に共通。 |
| `updatedAt` / `source` | 最後に保存した日時と保存元（`task-viewer`、`import` など）。 |

**version 1（旧形式）**: 1件の選択（`projectId` / `itemId`）と、補助の参照ピン（`refs`）を持っていた。読み込み時に、選択を先頭、参照ピンをその後ろに並べた `selections` に変換する。次に保存したときに version 2 になる。

## AIからの見え方

- `python3 -m task_viewer.context`（`--prompt`、`--json`、`--markdown`）と `data/current-context.md` は、選択をすべて列挙する。各選択について、Project、Item、親までの経路、子を出す。
- `--validate` は、選択ごとに次を警告する。
  - Projectが無い（`missing-project`）
  - Itemが無い（`missing-item`）
  - 完了したItemに未完了の子がある（`done-item-open-children`）
- `data/context-history.jsonl` には、変更前後の選択一覧を1行ずつ追記する。

## 選択を前提にした追加（`--in-context`）

ユーザーが「これにメモ足して」のように対象を省略したとき、AIは `python3 -m task_viewer.tasks add ... --in-context` で選択中の場所に追加する。追加先は推測しない。

- 選択が1件で、Itemを選んでいて `scope` が `item` / `item-subtree`: そのItemの子。
- 選択が1件で、Projectを選んでいるか `scope` が `project`: そのProjectの直下。
- 選択が0件: 失敗する（終了コード1）。
- 選択が2件以上: 失敗する（終了コード1、`error: ambiguous_context`、選択の一覧を返す）。AIはユーザーにどれか確認するか、`--project` / `--parent` で指定する。
