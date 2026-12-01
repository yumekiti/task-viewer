import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react'
import { useState, type DragEvent } from 'react'
import { displayRawTitle, duePillClass, formatDate, isDueOnlyTitle, isOverdue, plainText, todayDateString } from '../lib/format'
import { boardCards, type BoardCard } from '../lib/tree'
import { useViewer } from '../model'
import type { Project } from '../types'
import { EmptyDatabasePanel } from './panels'

// Spec: docs/spec/calendar.md. Like Trello's calendar view: tasks with a due date on a month grid,
// dragged to another day to change the due date. Narrow screens get a list by day instead.

const WEEK = ['月', '火', '水', '木', '金', '土', '日']
const PER_DAY = 4

function iso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

// Every day shown for the month: whole weeks from the Monday on or before the 1st.
function monthDays(year: number, month: number): Date[] {
  const first = new Date(year, month, 1)
  const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7))
  const last = new Date(year, month + 1, 0)
  const end = new Date(year, month + 1, 0 + ((7 - last.getDay()) % 7))
  const days: Date[] = []
  for (let day = new Date(start); day <= end; day.setDate(day.getDate() + 1)) days.push(new Date(day))
  return days
}

// The date is already the cell, so it is dropped from the title; a bare date shows its parent's name
// (the same rule as the board, docs/spec/board.md).
function entryLabel({ item, parent }: BoardCard): string {
  return isDueOnlyTitle(item) && parent ? plainText(parent.title) : plainText(displayRawTitle(item, true))
}

function Entry({ card }: { card: BoardCard }) {
  const { detailId, setDetailId } = useViewer()
  const { item, project } = card
  const done = item.type === 'done'
  const label = entryLabel(card)
  return (
    <button
      className={`detail-item calendar-entry block w-full min-w-0 cursor-grab rounded border px-1.5 py-0.5 text-left text-xs leading-snug transition-colors active:cursor-grabbing ${
        done ? 'border-line bg-doneSoft text-done line-through' : isOverdue(item) ? 'border-red-200 bg-red-50 text-red-800' : 'border-line bg-white text-ink hover:border-action'
      } ${detailId === item.id ? 'ring-2 ring-action' : ''}`}
      type="button"
      draggable={!done}
      data-item-id={item.id}
      aria-label={`${project.title}: ${label}（期限 ${formatDate(item.due)}${done ? '、完了' : isOverdue(item) ? '、期限切れ' : ''}）の詳細`}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', item.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onClick={() => setDetailId(detailId === item.id ? null : item.id)}
    >
      <span className="block truncate text-[10px] text-muted">{project.title}</span>
      <span className="block [overflow-wrap:anywhere]">{label}</span>
    </button>
  )
}

function useReschedule(cards: BoardCard[]) {
  const { applyOperations, showStatus } = useViewer()
  return async (itemId: string, day: string) => {
    const card = cards.find((entry) => entry.item.id === itemId)
    if (!card || card.item.due === day) return
    const before = card.item.due || null
    const title = entryLabel(card)
    const result = await applyOperations([{ op: 'update_item', id: itemId, due: day }])
    if (!result) return
    showStatus(`「${title}」の期限を ${formatDate(day)} にしました。`, 'ok', () =>
      applyOperations([{ op: 'update_item', id: itemId, due: before }]).then((done) => done && showStatus('期限を元に戻しました。', 'ok')),
    )
  }
}

function Day({ date, inMonth, cards, onDrop }: { date: Date; inMonth: boolean; cards: BoardCard[]; onDrop: (itemId: string, day: string) => void }) {
  const [over, setOver] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const day = iso(date)
  const today = day === todayDateString()
  const shown = expanded ? cards : cards.slice(0, PER_DAY)
  return (
    <div
      className={`calendar-day flex min-h-24 min-w-0 flex-col gap-1 border-t border-l border-line p-1 ${inMonth ? 'bg-white' : 'bg-paper text-muted'} ${over ? 'ring-2 ring-action ring-inset' : ''}`}
      data-day={day}
      onDragOver={(event: DragEvent) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        onDrop(event.dataTransfer.getData('text/plain'), day)
      }}
    >
      <span className={`self-start rounded-full px-1.5 text-xs font-bold ${today ? 'bg-action text-white' : ''}`}>
        {date.getDate() === 1 ? `${date.getMonth() + 1}/1` : date.getDate()}
        {today && <span className="sr-only">（今日）</span>}
      </span>
      {shown.map((card) => (
        <Entry key={card.item.id} card={card} />
      ))}
      {cards.length > PER_DAY && (
        <button className="text-left text-xs font-bold text-muted underline hover:text-action" type="button" onClick={() => setExpanded(!expanded)}>
          {expanded ? 'たたむ' : `ほか${cards.length - PER_DAY}件`}
        </button>
      )}
    </div>
  )
}

export function Calendar({ projects }: { projects: Project[] }) {
  const { state, filters } = useViewer()
  const now = new Date()
  const [month, setMonth] = useState({ year: now.getFullYear(), month: now.getMonth() })
  const all = boardCards(projects, filters.query, filters)
  const reschedule = useReschedule(all)
  if (!state?.projects.length) return <EmptyDatabasePanel />

  const dated = all.filter((card) => card.item.due)
  const undated = all.length - dated.length
  const byDay = new Map<string, BoardCard[]>()
  for (const card of dated) byDay.set(card.item.due!, [...(byDay.get(card.item.due!) || []), card])
  // Open work first, then by the tree order (the board cards come in tree order already).
  byDay.forEach((list) => list.sort((a, b) => Number(a.item.type === 'done') - Number(b.item.type === 'done')))
  const days = monthDays(month.year, month.month)
  const step = (delta: number) => {
    const next = new Date(month.year, month.month + delta, 1)
    setMonth({ year: next.getFullYear(), month: next.getMonth() })
  }
  const inMonthDays = days.filter((date) => date.getMonth() === month.month)
  const monthHasTasks = inMonthDays.some((date) => byDay.has(iso(date)))

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-actionSoft hover:text-action" type="button" aria-label="前の月" onClick={() => step(-1)}>
          <CaretLeftIcon aria-hidden />
        </button>
        <h2 id="calendarMonth" className="min-w-28 text-center text-base font-bold" aria-live="polite">
          {month.year}年{month.month + 1}月
        </h2>
        <button className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-actionSoft hover:text-action" type="button" aria-label="次の月" onClick={() => step(1)}>
          <CaretRightIcon aria-hidden />
        </button>
        <button className="rounded-md px-2 py-1 text-xs font-bold text-action hover:bg-actionSoft" type="button" onClick={() => setMonth({ year: now.getFullYear(), month: now.getMonth() })}>
          今月
        </button>
        <p className="ml-auto text-xs text-muted">
          タスクを別の日にドラッグすると期限が変わります。{undated > 0 && ` 期限のないタスク ${undated}件はカレンダーに出ません。`}
        </p>
      </div>

      {/* Month grid from md up. */}
      <div className="hidden md:block">
        <div className="grid grid-cols-7 text-center text-xs font-bold text-muted">
          {WEEK.map((name) => (
            <div key={name} className="py-1">
              {name}
            </div>
          ))}
        </div>
        <div id="calendarGrid" className="grid grid-cols-7 border-r border-b border-line">
          {days.map((date) => (
            <Day key={iso(date)} date={date} inMonth={date.getMonth() === month.month} cards={byDay.get(iso(date)) || []} onDrop={reschedule} />
          ))}
        </div>
      </div>

      {/* A list by day on narrow screens, where seven columns would be unreadable. */}
      <ol id="calendarAgenda" className="grid gap-3 md:hidden">
        {inMonthDays
          .filter((date) => byDay.has(iso(date)))
          .map((date) => (
            <li key={iso(date)} className="grid gap-1">
              <h3 className={`text-xs font-bold ${iso(date) === todayDateString() ? 'text-action' : 'text-muted'}`}>
                {date.getMonth() + 1}/{date.getDate()}（{WEEK[(date.getDay() + 6) % 7]}）{iso(date) === todayDateString() && ' 今日'}
              </h3>
              {(byDay.get(iso(date)) || []).map((card) => (
                <div key={card.item.id} className="flex items-start gap-2">
                  <span className={`shrink-0 ${duePillClass(card.item)}`}>{formatDate(card.item.due).slice(5)}</span>
                  <div className="min-w-0 flex-1">
                    <Entry card={card} />
                  </div>
                </div>
              ))}
            </li>
          ))}
        {!monthHasTasks && <li className="text-sm text-muted">この月に期限のあるタスクはありません。</li>}
      </ol>
    </div>
  )
}
