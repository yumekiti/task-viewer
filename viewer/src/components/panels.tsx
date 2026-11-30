import type { LoadProblem } from '../api'
import { useViewer } from '../model'

// Shown when the database has no projects yet (a fresh setup).
export function EmptyDatabasePanel() {
  const code = 'rounded bg-white px-2 py-1 text-xs'
  return (
    <div className="grid gap-2 rounded-md border border-line bg-paper p-4 text-sm">
      <p className="font-bold">タスクがまだ登録されていません。</p>
      <p className="text-muted">次のどれかで始められます（コマンドはリポジトリのフォルダで実行）。</p>
      <ul className="grid gap-2">
        <li>
          以前のMarkdownのタスクを取り込む:
          <br />
          <code className={code}>docker compose exec task-viewer python3 -m task_viewer.import_markdown</code>
        </li>
        <li>
          サンプルで試す:
          <br />
          <code className={code}>docker compose exec task-viewer python3 -m task_viewer.import_markdown --task-file data/samples/2026h2.example.md</code>
        </li>
        <li>
          AIやCLIでProjectを作る:
          <br />
          <code className={code}>docker compose exec task-viewer python3 -m task_viewer.tasks add-project "名前" --workspace work</code>
        </li>
      </ul>
    </div>
  )
}

// Shown when filters hide everything; one click brings every task back.
export function NoMatchesPanel() {
  const { clearFilters } = useViewer()
  return (
    <div className="grid justify-items-center gap-2 py-6 text-center text-sm text-muted">
      <p>絞り込みの条件に合う項目がありません。</p>
      <button className="clear-filters rounded-md border border-line bg-white px-3 py-1.5 font-bold text-ink transition-colors hover:text-action" type="button" onClick={clearFilters}>
        絞り込みを解除
      </button>
    </div>
  )
}

export function LoadErrorPanel({ problem }: { problem: LoadProblem }) {
  const { loadState } = useViewer()
  const unreachable = problem.kind === 'unreachable'
  return (
    <div className="grid gap-2 rounded-md border border-warn/30 bg-warnSoft/50 p-4 text-sm" role="alert">
      <p className="font-bold text-warn">{unreachable ? 'サーバーに接続できません。' : 'タスクを読み込めませんでした。'}</p>
      <p>{unreachable ? 'サーバーを起動してください。起動すると自動で読み込み直します。' : problem.message}</p>
      {unreachable && <code className="justify-self-start rounded bg-white px-2 py-1 text-xs">docker compose up -d task-viewer</code>}
      <button className="retry-load justify-self-start rounded-md border border-line bg-white px-3 py-1.5 text-sm font-bold transition-colors hover:text-action" type="button" onClick={() => loadState()}>
        再読み込み
      </button>
    </div>
  )
}
