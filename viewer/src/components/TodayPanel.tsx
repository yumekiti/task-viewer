import { duePillClass, formatDate, relativeDueLabel, statusLabel } from '../lib/format'
import { findNode } from '../lib/tree'
import { useViewer } from '../model'
import type { TodayItem } from '../types'
import { EditButton, SelectBox, StatusControl, Title } from './controls'

// The nearby list only holds open tasks, so a task completed from it would vanish and shift the
// rows under the cursor. Completed rows stay in place (as done) until the filters change.
function useTodayRows(): TodayItem[] {
  const { state, todayKept } = useViewer()
  if (!state) return []
  const rows = state.today.filter((item) => item.due)
  const kept = [...todayKept.entries()].sort((a, b) => a[1].index - b[1].index)
  for (const [itemId, entry] of kept) {
    if (rows.some((row) => row.id === itemId)) continue
    const node = findNode(state.projects, itemId)
    if (!node) continue
    rows.splice(Math.min(entry.index, rows.length), 0, { ...entry.item, type: node.item.type, status: node.item.status })
  }
  return rows
}

// Labeled 近いもの in the UI: the short, always-visible Today Queue (docs/policies/ui-priority.md).
export function TodayPanel() {
  const { state } = useViewer()
  const rows = useTodayRows()
  return (
    <section id="nearbySection" className="min-w-0 border-b border-line pb-3" aria-label="nearby tasks">
      <div className="grid gap-2">
        <h2 className="text-xs font-bold text-muted">近いもの</h2>
        <div id="todayPanel" className="grid gap-1">
          {state && !rows.length && <div className="px-4 py-4 text-sm font-bold text-muted">日付つきOpen itemなし</div>}
          {rows.map((item) => {
            const done = item.type === 'done'
            return (
              <div
                key={item.id}
                className={`grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem_2.5rem] items-center gap-2 overflow-hidden rounded-md border border-transparent px-2 py-2 transition-colors hover:bg-white ${done ? 'text-done' : ''}`}
              >
                <div className="min-w-0">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2">
                    <StatusControl item={item} label={statusLabel(item, 'open')} />
                    <span className="min-w-0 text-xs font-bold text-muted [overflow-wrap:anywhere]">
                      {item.workspace} / {item.projectTitle}
                    </span>
                  </div>
                  <span className="mt-0.5 block text-sm leading-snug [overflow-wrap:anywhere]">
                    <Title item={item} stripDue />
                  </span>
                  {item.due && (
                    <span className={`mt-2 inline-flex ${duePillClass(item)}`}>
                      {formatDate(item.due)}
                      {done ? '' : ` (${relativeDueLabel(item.due)})`}
                    </span>
                  )}
                </div>
                <EditButton item={item} />
                <SelectBox projectId={item.projectId} itemId={item.id} label={item.title} />
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
