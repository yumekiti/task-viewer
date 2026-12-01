import { hasAttributeFilter, type SortOrder } from '../lib/filters'
import { CaretLineLeftIcon, CaretLineRightIcon, ListChecksIcon } from '@phosphor-icons/react'
import { useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { BOARD_COLUMNS, DOING_SOFT_LIMIT, DONE_COLUMN_LIMIT, STATUS_LABELS, type BoardColumn } from '../lib/constants'
import { duePillClass, dueText, isDueOnlyTitle, plainText } from '../lib/format'
import { boardCards, type BoardCard } from '../lib/tree'
import { useViewer } from '../model'
import type { Project } from '../types'
import { DetailButton, EditButton, InlineMarkdown, ItemMeta, SelectBox, Title } from './controls'
import { AddHereButton, InlineAddForm } from './InlineAdd'
import { EmptyDatabasePanel, NoMatchesPanel } from './panels'

// Column rules and card contents are specified in docs/spec/board.md.

function columnOf(status: string): BoardColumn {
  return BOARD_COLUMNS.find((column) => (column.statuses as readonly string[]).includes(status)) || BOARD_COLUMNS[0]
}

function compareByDue(a: BoardCard, b: BoardCard): number {
  return (a.item.due || '9999-99-99').localeCompare(b.item.due || '9999-99-99')
}

const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 }

// Card order inside a column (docs/spec/filters.md). Ties fall back to the due date, then keep the tree
// order (Array.prototype.sort is stable).
function comparator(sort: SortOrder): (a: BoardCard, b: BoardCard) => number {
  if (sort === 'priority')
    return (a, b) => (PRIORITY_RANK[a.item.priority || 'normal'] ?? 1) - (PRIORITY_RANK[b.item.priority || 'normal'] ?? 1) || compareByDue(a, b)
  if (sort === 'updated') return (a, b) => (b.item.updated || '').localeCompare(a.item.updated || '') || compareByDue(a, b)
  // The hand-made order lives in the tree; cards already come in tree order and the sort is stable.
  if (sort === 'manual') return () => 0
  return compareByDue
}

function useMove() {
  const { moveItem } = useViewer()
  // Moving within the same column (e.g. waiting -> blocked by drag) changes nothing.
  return (card: BoardCard, target: BoardColumn) => {
    const from = card.item.status
    if (columnOf(from).id === target.id) return
    moveItem(card.item.id, from, target.statuses[0], plainText(card.item.title), target.label, STATUS_LABELS[from] || from)
  }
}

function Card({ card, dragged, onDrag }: { card: BoardCard; dragged: boolean; onDrag: (id: string | null) => void }) {
  const { setDragging } = useViewer()
  const move = useMove()
  const { project, item, parent, openChildren, totalChildren } = card
  const done = item.type === 'done'
  // The board flattens the hierarchy, so the card shows where it belongs.
  // A bare date (a schedule entry) is shown under its parent's name, one level up the path.
  const borrow = isDueOnlyTitle(item) && parent
  const path = parent && !borrow ? `${project.title} > ${plainText(parent.title)}` : project.title
  const title = borrow ? `${plainText(parent!.title)} ${plainText(item.title)}` : plainText(item.title)
  const subStatus = ['waiting', 'blocked', 'delegated', 'closed'].includes(item.status)
  const column = columnOf(item.status)
  return (
    <li
      className={`board-card quiet-row relative grid min-w-0 cursor-grab grid-cols-[minmax(0,1fr)_2rem] gap-1 rounded-md border border-line bg-white p-2 shadow-[0_1px_2px_rgba(35,44,31,0.08)] active:cursor-grabbing ${done ? 'text-done' : 'text-ink'} ${dragged ? 'opacity-50' : ''}`}
      draggable
      data-item-id={item.id}
      data-status={item.status}
      data-title={title}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', item.id)
        event.dataTransfer.effectAllowed = 'move'
        setDragging(true)
        onDrag(item.id)
      }}
      onDragEnd={() => {
        setDragging(false)
        onDrag(null)
      }}
    >
      <div className="min-w-0">
        <p className="board-path text-xs text-muted [overflow-wrap:anywhere]">{path}</p>
        <p className="mt-0.5 text-sm leading-snug font-bold [overflow-wrap:anywhere]">
          {borrow ? <InlineMarkdown text={parent!.title} /> : <Title item={item} stripDue={Boolean(item.due)} />}
        </p>
        <ItemMeta item={item} className="mt-1" />
        {/* One row for status, due date, child count, then the move select and the detail / edit buttons, which
            step back until the card is pointed at or focused (Trello keeps the card front to title and badges). */}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {subStatus && <span className="rounded-full bg-warnSoft px-2 py-0.5 text-xs font-bold text-warn">{STATUS_LABELS[item.status]}</span>}
          {item.due && <span className={duePillClass(item)}>{dueText(item)}</span>}
          {totalChildren > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-muted">
              <ListChecksIcon aria-hidden />子 {totalChildren - openChildren}/{totalChildren}
            </span>
          )}
          <span className="card-actions quiet-action ml-auto flex items-center gap-0.5">
          <select
            className="board-move h-7 max-w-[5rem] cursor-pointer rounded-md border border-field bg-white px-1 text-xs text-muted outline-none transition-colors hover:text-action focus:border-action focus:text-ink"
            data-item-id={item.id}
            data-status={item.status}
            aria-label={`移動先: ${title}`}
            value={column.id}
            onChange={(event) => {
              const target = BOARD_COLUMNS.find((entry) => entry.id === event.target.value)
              if (target) move(card, target)
            }}
          >
            {BOARD_COLUMNS.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
            <DetailButton item={item} />
            <EditButton item={item} />
          </span>
        </div>
      </div>
      <div className="grid content-start justify-items-end">
        <SelectBox projectId={project.id} itemId={item.id} label={item.title} />
      </div>
    </li>
  )
}

function Column({
  column,
  cards,
  all,
  collapsed,
  onToggle,
}: {
  column: BoardColumn
  cards: BoardCard[]
  all: BoardCard[]
  collapsed: boolean
  onToggle: () => void
}) {
  const { showAllDone, setShowAllDone } = useViewer()
  const move = useMove()
  const [over, setOver] = useState(false)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const isDone = column.id === 'done'
  const visible = isDone && !showAllDone ? cards.slice(0, DONE_COLUMN_LIMIT) : cards
  const hidden = cards.length - visible.length

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    const card = all.find((entry) => entry.item.id === event.dataTransfer.getData('text/plain'))
    if (card) move(card, column)
  }
  const dropProps = {
    'data-column': column.id,
    'aria-labelledby': `column-${column.id}`,
    onDragOver: (event: DragEvent) => {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      setOver(true)
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
    },
    onDrop,
  }

  // Collapsed by the user (Jira's column collapse): a narrow strip that still takes drops. Nothing
  // collapses or widens on its own (docs/spec/board.md).
  if (collapsed) {
    return (
      <section className={`board-column board-column-collapsed flex min-w-0 snap-start flex-col items-center rounded-md bg-paper py-2 ${over ? 'ring-2 ring-action' : ''}`} {...dropProps}>
        <button
          className="flex h-full w-full flex-col items-center gap-2 rounded-md px-1 py-1 text-xs font-bold text-muted transition-colors hover:bg-white hover:text-action"
          type="button"
          aria-expanded={false}
          aria-label={`${column.label}の列を開く（${cards.length}件）`}
          title="列を開く"
          onClick={onToggle}
        >
          <CaretLineRightIcon aria-hidden />
          <span id={`column-${column.id}`} className="[writing-mode:vertical-rl]">
            {column.label}
          </span>
          <span>{cards.length}</span>
        </button>
      </section>
    )
  }

  return (
    <section className={`board-column flex min-w-0 snap-start flex-col gap-2 rounded-md bg-paper p-2 ${over ? 'ring-2 ring-action' : ''}`} {...dropProps}>
      <h3 id={`column-${column.id}`} className="sticky top-0 z-10 -mx-2 -mt-2 flex items-center justify-between gap-x-2 rounded-t-md bg-paper px-3 pt-2 pb-1 text-xs font-bold text-muted">
        <span>{column.label}</span>
        <span className="flex items-center gap-1">
          {cards.length}
          <button
            className="inline-flex h-6 w-6 items-center justify-center rounded text-muted transition-colors hover:bg-white hover:text-action"
            type="button"
            aria-expanded
            aria-label={`${column.label}の列を畳む`}
            title="列を畳む"
            onClick={onToggle}
          >
            <CaretLineLeftIcon aria-hidden />
          </button>
        </span>
      </h3>
      {/* Right under the heading, so a long column never hides it (Linear puts "+" in the heading). */}
      {!isDone &&
        (adding ? (
          <InlineAddForm status={column.statuses[0]} label={`${column.label}に追加`} close={() => setAdding(false)} />
        ) : (
          <AddHereButton label={`${column.label}に追加`} onClick={() => setAdding(true)} />
        ))}
      {column.id === 'doing' && cards.length >= DOING_SOFT_LIMIT && (
        <p className="board-wip-note rounded bg-warnSoft px-2 py-1 text-xs font-bold text-warn" role="note">
          着手中が{cards.length}件あります。終わらせるか「待ち・ブロック」に移すと、次に進めやすくなります。
        </p>
      )}
      <ul className="grid gap-2" role="list">
        {visible.length ? (
          visible.map((card) => <Card key={card.item.id} card={card} dragged={draggedId === card.item.id} onDrag={setDraggedId} />)
        ) : (
          <li className="px-1 py-2 text-xs text-muted">なし</li>
        )}
      </ul>
      {isDone && cards.length > DONE_COLUMN_LIMIT && (
        <button
          id="toggleDoneCards"
          className="px-1 py-1 text-left text-xs font-bold text-muted underline transition-colors hover:text-action"
          type="button"
          onClick={() => setShowAllDone(!showAllDone)}
        >
          {showAllDone ? '最近のものだけ表示' : `ほか${hidden}件を表示`}
        </button>
      )}
    </section>
  )
}

// As in Trello, Linear and Jira, the board fits the window from wide (1440px) up, where the nearby list
// sits in the right column: it scrolls inside itself, so the column headers (name and count) stay in
// view. Its top depends on the header above, so it is measured. Below wide the nearby list sits above
// the tabs and pushes the board down, so the board is simply one screen tall: scroll the page until it
// fills the window, then it scrolls inside itself and its sideways scrollbar stays at the bottom of the
// screen instead of under the longest column (docs/spec/board.md).

// Room for the padding below the board (main and page, 0.75rem each) so the page itself does not scroll.
const BOTTOM_GAP = 28

function useFitToWindow() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const wide = window.matchMedia('(min-width: 90rem)')
    const fit = () => {
      const board = ref.current
      if (!board) return
      if (!wide.matches) {
        board.style.height = 'max(20rem, calc(100dvh - 1.5rem))'
        return
      }
      const top = board.getBoundingClientRect().top + window.scrollY
      board.style.height = `max(20rem, calc(100dvh - ${Math.round(top) + BOTTOM_GAP}px))`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(document.body)
    wide.addEventListener('change', fit)
    return () => {
      observer.disconnect()
      wide.removeEventListener('change', fit)
    }
  })
  return ref
}

export function Board({ projects }: { projects: Project[] }) {
  const { state, filters } = useViewer()
  const boardRef = useFitToWindow()
  const [collapsed, toggleColumn] = useCollapsedColumns()
  if (!state?.projects.length) return <EmptyDatabasePanel />
  const cards = boardCards(projects, filters.query, filters)
  const filtering = Boolean(filters.query.trim()) || filters.workspace !== 'all' || filters.projectFilter !== 'all' || hasAttributeFilter(filters)
  if (!cards.length && filtering) return <NoMatchesPanel />
  const columns = BOARD_COLUMNS.map((column) => {
    const inColumn = cards.filter((card) => (column.statuses as readonly string[]).includes(card.item.status))
    if (column.id === 'done') inColumn.sort((a, b) => (b.item.completed || '').localeCompare(a.item.completed || ''))
    else inColumn.sort(comparator(filters.sort))
    return { column, cards: inColumn }
  })
  // Fixed-width columns from the left, as in Trello or Linear: no column ever changes width with the
  // screen or with its cards; a board wider than the screen scrolls sideways (docs/spec/board.md).
  return (
    <>
      <p className="mb-2 text-xs text-muted">カードはドラッグするか、カードを指すと出る「移動先」のセレクトで別の列に移せます。</p>
      <div
        id="boardColumns"
        ref={boardRef}
        className="grid snap-x grid-flow-col justify-start gap-2 overflow-auto pb-2"
        style={{ gridTemplateColumns: columns.map(({ column }) => (collapsed.includes(column.id) ? '3rem' : '16rem')).join(' ') }}
      >
        {columns.map(({ column, cards: inColumn }) => (
          <Column
            key={column.id}
            column={column}
            cards={inColumn}
            all={cards}
            collapsed={collapsed.includes(column.id)}
            onToggle={() => toggleColumn(column.id)}
          />
        ))}
      </div>
    </>
  )
}

// Columns the user collapsed, kept in this browser (docs/spec/board.md "列").
const COLLAPSED_KEY = 'task-viewer.board.collapsed.v1'

function useCollapsedColumns(): [string[], (id: string) => void] {
  const [collapsed, setCollapsed] = useState<string[]>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]')
      return Array.isArray(value) ? value.filter((id) => BOARD_COLUMNS.some((column) => column.id === id)) : []
    } catch {
      return []
    }
  })
  // Built on the latest state, so two quick toggles both count.
  const toggle = (id: string) =>
    setCollapsed((previous) => {
      const next = previous.includes(id) ? previous.filter((entry) => entry !== id) : [...previous, id]
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next))
      } catch {
        // Storage may be unavailable; the columns still collapse until the page is reloaded.
      }
      return next
    })
  return [collapsed, toggle]
}
