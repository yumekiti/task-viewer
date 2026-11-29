# Data directory

タスク本文、メタ情報、Current Contextの状態ファイルは `data/` に置く。`data/` は `.gitignore` と `.dockerignore` で除外し、gitにもDockerイメージにも入れない。社内リンクやチケット番号を含む個人データなので、リポジトリには架空のサンプルだけを置く。

パスの解決は `task_viewer/paths.py` だけで行う。APIとCLIは同じモジュールを使い、パスを個別に組み立てない。

## Files

| ファイル | 役割 | 書く人 |
| --- | --- | --- |
| `data/2026h2.md` | 人間が読むための作業一覧。タスクの正本。メタ情報は最小限にする。 | 人間、外部AI/編集プロセス |
| `data/2026h2.meta.md` | AIやツールが参照する補助情報。ID、状態、更新日、分類、追記先候補など。 | 人間、外部AI/編集プロセス |
| `data/current-context.json` | Webビューで選択中のProject/Item、mode、scope、参照ピン。タスクの正本ではない。 | Webビュー |
| `data/current-context.md` | `current-context.json` とタスク本文から生成する、人間/AI向けの現在Contextスナップショット。 | Webビュー、`python3 -m task_viewer.context --write-md` |
| `data/context-history.jsonl` | Context選択変更のappend-only履歴。 | Webビュー |

人間が日常的に編集する入口は `data/2026h2.md`。AIが追記先判定や「今日やること」の判断に使う情報は、必要に応じて `.meta.md` 側へ寄せる。2ファイルの書き方は [markdown-task-format.md](./markdown-task-format.md) と [metadata-design.md](./metadata-design.md) に従う。

`current-context.*` と `context-history.jsonl` は作業セッションごとに変わるローカル状態であり、タスク本文の正本ではない。タスクの追加、完了、親子関係の変更は `data/2026h2.md` と必要なメタ情報へ反映する。

Webビューはタスク本文を `/api/task-markdown` 経由で読む。`data/` を静的ファイルとして公開しない。

## Samples

初回セットアップ用のサンプルは `data/samples/` に置く。`data/` の中でこのディレクトリだけはgitで管理する（`.gitignore` で除外の対象外にしている）。架空のデータのみを置き、実データをサンプルへコピーしない。実データを誤って `data/samples/` に保存するとコミットされるので注意する。コピー手順は [README.md](../../README.md) の Run に書く。

## Path variables

既定値のままで動く。別の場所を使う場合だけ `.env` またはシェルで指定する。

| 変数 | 既定値 | 用途 |
| --- | --- | --- |
| `TASK_ROOT` | カレントディレクトリ | リポジトリのルート。`data/` の既定位置と表示用の相対パスの基準。 |
| `TASK_DATA_DIR` | `<TASK_ROOT>/data` | データディレクトリ全体の場所。 |
| `TASK_FILE` | `<TASK_DATA_DIR>/2026h2.md` | タスク本文。 |
| `CONTEXT_FILE` | `<TASK_DATA_DIR>/current-context.json` | 選択中のContext。 |
| `CONTEXT_MARKDOWN_FILE` | `<TASK_DATA_DIR>/current-context.md` | Contextスナップショット。 |
| `CONTEXT_HISTORY_FILE` | `<TASK_DATA_DIR>/context-history.jsonl` | Context選択履歴。 |

Composeはリポジトリ全体を `/app` にマウントするので、ホストの `data/` がそのままコンテナから見える。

## tasks/ の廃止（完了 2026-11-29）

以前はこれらのファイルを `tasks/` に置いていた。`tasks/` は廃止し、実データは `data/`、サンプルは `data/samples/` に移した。新しいデータ、コード、docsで `tasks/` を参照しない。

## 今後の保存形式

タスクの正本はMarkdownファイルからSQLiteへ移し、JSONは必要なときにエクスポートできるだけにして、WebビューとAIの両方で管理する方針である（設計案はレビュー待ち、実装は未着手）。DBファイルも `data/` に置き、パスは `task_viewer/paths.py` で解決する。方針と設計の前提は [../product/storage-direction.md](../product/storage-direction.md) にまとめる。切り替えるまでは、この文書のMarkdown構成が現行仕様である。
