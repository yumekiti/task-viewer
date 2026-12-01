import { daysUntil, duePillClass, hasNamedStatus, isDueOnlyTitle, isOverdue, plainText, relativeDueLabel, shortDate, statusLabel } from '../lib/format'
import { findNode } from '../lib/tree'
import { useViewer } from '../model'
import type { Item, TodayItem } from '../types'
import { DetailButton, EditButton, InlineMarkdown, ItemMeta, SelectBox, StatusControl, Title } from './controls'
import { CollapseButton } from './SideStrip'

type Row = TodayItem & { parent: Item | null }

// The nearby list only holds open tasks, so a task completed from it would vanish and shift the
// rows under the cursor. Completed rows stay in place (as done) until the filters change.
function useTodayRows(): Row[] {
  const { state, todayKept } = useViewer()
  if (!state) return []
  const rows: TodayItem[] = state.today.filter((item) => item.due)
  const kept = [...todayKept.entries()].sort((a, b) => a[1].index - b[1].index)
  for (const [itemId, entry] of kept) {
    if (rows.some((row) => row.id === itemId)) continue
    const node = findNode(state.projects, itemId)
    if (!node) continue
    rows.splice(Math.min(entry.index, rows.length), 0, { ...entry.item, type: node.item.type, status: node.item.status })
  }
  return rows.map((row) => ({ ...row, parent: findNode(state.projects, row.id)?.parent || null }))
}

// Labeled 近いもの in the UI: the short, always-visible Today Queue (docs/policies/ui-priority.md).
// Each row: status (date or 期限切れ) and days left, then the title, then where it belongs.
export function TodayPanel() {
  const { state } = useViewer()
  const rows = useTodayRows()
  return (
    <section id="nearbySection" className="min-w-0" aria-labelledby="nearbyTitle">
      <h2 id="nearbyTitle" className="mb-1 flex items-center justify-between text-xs font-bold text-muted">
        <span>近いもの</span>
        <span className="flex items-center gap-1">
          {rows.length > 0 && rows.length}
          <CollapseButton side="nearby" label="近いもの" />
        </span>
      </h2>
      {/* Two columns while the list sits above the tabs, so it does not push the tasks far down. */}
      <div id="todayPanel" className="grid gap-0.5 md:grid-cols-2 wide:grid-cols-1">
        {state && !rows.length && <div className="px-2 py-3 text-sm text-muted">期限のある未完了のタスクはありません</div>}
        {rows.map((item) => {
          const done = item.type === 'done'
          // A bare date (a schedule entry) is shown under its parent's name.
          const borrow = isDueOnlyTitle(item) && item.parent
          const place = [item.workspace, item.projectTitle, !borrow && item.parent ? plainText(item.parent.title) : ''].filter(Boolean).join(' / ')
          return (
            <div
              key={item.id}
              className={`nearby-row quiet-row grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 rounded-md px-2 py-1.5 transition-colors hover:bg-white ${done ? 'text-done' : ''}`}
            >
              {/* Line 1: status and days left on the left, the buttons on the right. Lines 2-4 use the full width. */}
              <div className="flex min-w-0 flex-wrap items-center gap-x-1">
                <StatusControl item={item} label={isOverdue(item) || done || hasNamedStatus(item) ? statusLabel(item) : shortDate(item.due)} />
                {/* Days left only while it matters (overdue or within two weeks); further out the date says enough. */}
                {item.due && !done && daysUntil(item.due) <= 14 && <span className={duePillClass(item)}>{relativeDueLabel(item.due)}</span>}
              </div>
              <span className="flex items-center">
                <DetailButton item={item} />
                <EditButton item={item} />
                <SelectBox projectId={item.projectId} itemId={item.id} label={borrow ? `${plainText(item.parent!.title)} ${item.title}` : item.title} />
              </span>
              <div className="col-span-2 min-w-0">
                <p className="text-sm leading-snug font-bold [overflow-wrap:anywhere]">
                  {borrow ? <InlineMarkdown text={item.parent!.title} /> : <Title item={item} stripDue />}
                </p>
                <ItemMeta item={item} className="mt-0.5" />
                <p className="mt-0.5 text-xs text-muted [overflow-wrap:anywhere]">{place}</p>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
