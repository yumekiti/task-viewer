import { CalendarIcon, KanbanIcon, MagnifyingGlassIcon, PlusIcon, TableIcon, TreeStructureIcon } from '@phosphor-icons/react'
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { PRIORITY_LABELS, PRIORITY_ORDER } from '../lib/constants'
import {
  DUE_FILTER_LABELS,
  hasAttributeFilter,
  readSavedViews,
  sameFilters,
  SORT_LABELS,
  writeSavedViews,
  type DueFilter,
  type PriorityFilter,
  type SavedView,
  type SortOrder,
} from '../lib/filters'
import { collectTags } from '../lib/tree'
import { useViewer } from '../model'
import type { Filter, View } from '../types'

const TABS: { view: View; label: string; Icon: typeof KanbanIcon; panel: string }[] = [
  { view: 'tasks', label: 'Tasks', Icon: TreeStructureIcon, panel: 'projectRoot' },
  { view: 'board', label: '看板', Icon: KanbanIcon, panel: 'boardRoot' },
  { view: 'calendar', label: 'カレンダー', Icon: CalendarIcon, panel: 'calendarRoot' },
  { view: 'table', label: '表', Icon: TableIcon, panel: 'tableRoot' },
]

const FILTERS: Filter[] = ['open', 'all', 'done', 'notes']
const FILTER_LABELS: Record<Filter, string> = { open: 'Open', all: 'All', done: 'Done', notes: 'Notes' }

const SELECT_BASE = 'h-9 border-b border-line bg-white px-1 text-sm outline-none transition-colors focus:border-action'
const SELECT = `${SELECT_BASE} w-full`

export function Tabs() {
  const { view, setView, openProjectDialog } = useViewer()
  // When the tab row scrolls sideways (narrow screens), keep the selected tab in view. Only the row
  // scrolls; the page never jumps.
  useEffect(() => {
    const tab = document.getElementById(`tab-${view}`)
    const row = tab?.parentElement
    if (!tab || !row) return
    const reveal = () => {
      if (tab.offsetLeft < row.scrollLeft) row.scrollLeft = tab.offsetLeft
      else if (tab.offsetLeft + tab.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = tab.offsetLeft + tab.offsetWidth - row.clientWidth
    }
    reveal()
    // Tab widths change once the web font arrives and when the row resizes, so check again then.
    document.fonts?.ready.then(reveal)
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [view])
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    const next = TABS[(index + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length]
    setView(next.view)
    document.getElementById(`tab-${next.view}`)?.focus()
  }
  return (
    <div className="mb-2 flex items-end justify-between gap-2 border-b border-line sm:gap-4">
      {/* Tab names never wrap; on a narrow screen the row scrolls sideways instead (2026-12-02 review). */}
      <div className="relative flex min-w-0 gap-3 overflow-x-auto text-sm font-bold sm:gap-4" role="tablist" aria-label="表示の切り替え">
        {TABS.map(({ view: tabView, label, Icon, panel }, index) => {
          const active = tabView === view
          return (
            <button
              key={tabView}
              id={`tab-${tabView}`}
              className={`view-tab -mb-px inline-flex shrink-0 items-center gap-1 border-b-2 px-1 py-2 whitespace-nowrap ${active ? 'border-action text-action' : 'border-transparent text-muted transition-colors hover:text-action'}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={panel}
              tabIndex={active ? 0 : -1}
              onClick={() => setView(tabView)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              <Icon aria-hidden />
              {label}
            </button>
          )
        })}
      </div>
      <button
        id="addProjectButton"
        className="mb-1 inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-sm font-bold whitespace-nowrap text-action transition-colors hover:bg-actionSoft"
        type="button"
        onClick={() => openProjectDialog(null)}
      >
        <PlusIcon aria-hidden /> Project
      </button>
    </div>
  )
}

// Priority / label / due filters (docs/spec/filters.md), for both tabs. A select that narrows is
// highlighted, so a hidden task is never a mystery, and one click clears all three.
function AttributeFilters() {
  const { state, filters, changeFilters } = useViewer()
  const tags = collectTags(state?.projects || [])
  const active = (on: boolean) => (on ? 'border-action font-bold text-action' : 'text-ink')
  return (
    <div id="attributeFilters" className="flex w-full flex-wrap items-center gap-2 md:w-auto">
      <select
        id="priorityFilter"
        className={`${SELECT_BASE} ${active(filters.priority !== 'all')}`}
        aria-label="優先度で絞り込む"
        value={filters.priority}
        onChange={(event) => changeFilters({ priority: event.target.value as PriorityFilter })}
      >
        <option value="all">すべての優先度</option>
        {PRIORITY_ORDER.map((value) => (
          <option key={value} value={value}>
            優先度 {PRIORITY_LABELS[value]}
          </option>
        ))}
      </select>
      <select
        id="tagFilter"
        className={`${SELECT_BASE} max-w-[12rem] ${active(filters.tag !== 'all')}`}
        aria-label="ラベルで絞り込む"
        value={filters.tag}
        onChange={(event) => changeFilters({ tag: event.target.value })}
      >
        <option value="all">すべてのラベル</option>
        {tags.map((tag) => (
          <option key={tag} value={tag}>
            #{tag}
          </option>
        ))}
        {filters.tag !== 'all' && !tags.includes(filters.tag) && <option value={filters.tag}>#{filters.tag}（使われていない）</option>}
      </select>
      <select
        id="dueFilter"
        className={`${SELECT_BASE} ${active(filters.due !== 'all')}`}
        aria-label="期限で絞り込む"
        value={filters.due}
        onChange={(event) => changeFilters({ due: event.target.value as DueFilter })}
      >
        {(Object.keys(DUE_FILTER_LABELS) as DueFilter[]).map((value) => (
          <option key={value} value={value}>
            {DUE_FILTER_LABELS[value]}
          </option>
        ))}
      </select>
      {hasAttributeFilter(filters) && (
        <button
          id="clearAttributeFilters"
          className="text-xs font-bold text-muted underline transition-colors hover:text-action"
          type="button"
          onClick={() => changeFilters({ priority: 'all', tag: 'all', due: 'all' })}
        >
          条件を解除
        </button>
      )}
    </div>
  )
}

// Card order inside board columns. The tree keeps its hand-made order, so this shows on the board only.
function SortSelect() {
  const { filters, changeFilters, view } = useViewer()
  return (
    <select
      id="sortOrder"
      className={`${SELECT_BASE} ${filters.sort !== 'due' ? 'border-action font-bold text-action' : 'text-ink'}`}
      aria-label="看板の並べ替え"
      value={filters.sort}
      hidden={view !== 'board'}
      onChange={(event) => changeFilters({ sort: event.target.value as SortOrder })}
    >
      {(Object.keys(SORT_LABELS) as SortOrder[]).map((value) => (
        <option key={value} value={value}>
          {SORT_LABELS[value]}
        </option>
      ))}
    </select>
  )
}

// Saved views: name the current filters and sort, and bring them back later (docs/spec/filters.md).
// The name is typed into an inline field, never a browser prompt.
function SavedViews() {
  const { filters, changeFilters, showStatus } = useViewer()
  const [views, setViews] = useState<SavedView[]>(readSavedViews)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  const current = views.find((entry) => sameFilters(entry.filters, filters))

  useEffect(() => {
    if (naming) nameRef.current?.focus()
  }, [naming])

  const store = (next: SavedView[], message: string) => {
    if (!writeSavedViews(next)) {
      showStatus('このブラウザでは条件を保存できませんでした。', 'warn')
      return
    }
    setViews(next)
    showStatus(message, 'ok')
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    store([...views.filter((entry) => entry.name !== trimmed), { name: trimmed, filters }], `条件「${trimmed}」を保存しました。`)
    setNaming(false)
    setName('')
  }

  if (naming) {
    return (
      <form id="saveViewForm" className="flex items-center gap-1" onSubmit={save}>
        <input
          id="saveViewName"
          ref={nameRef}
          className={`${SELECT_BASE} w-40`}
          value={name}
          maxLength={40}
          placeholder="条件の名前"
          aria-label="保存する条件の名前"
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && setNaming(false)}
        />
        <button className="rounded-md bg-action px-2 py-1 text-xs font-bold text-white disabled:opacity-50" type="submit" disabled={!name.trim()}>
          保存
        </button>
        <button className="px-1 text-xs font-bold text-muted hover:text-action" type="button" onClick={() => setNaming(false)}>
          やめる
        </button>
      </form>
    )
  }
  return (
    <div id="savedViews" className="flex items-center gap-2">
      {views.length > 0 && (
        <select
          id="savedViewSelect"
          className={`${SELECT_BASE} max-w-[12rem] ${current ? 'border-action font-bold text-action' : 'text-ink'}`}
          aria-label="保存した条件"
          value={current?.name || ''}
          onChange={(event) => {
            const view = views.find((entry) => entry.name === event.target.value)
            if (view) changeFilters(view.filters)
          }}
        >
          <option value="" disabled>
            保存した条件…
          </option>
          {views.map((entry) => (
            <option key={entry.name} value={entry.name}>
              {entry.name}
            </option>
          ))}
        </select>
      )}
      {current ? (
        <button
          id="deleteSavedView"
          className="text-xs font-bold text-muted underline transition-colors hover:text-warn"
          type="button"
          onClick={() => store(views.filter((entry) => entry.name !== current.name), `条件「${current.name}」を削除しました。`)}
        >
          この条件を削除
        </button>
      ) : (
        <button id="openSaveView" className="text-xs font-bold text-action underline transition-colors hover:text-ink" type="button" onClick={() => setNaming(true)}>
          条件を保存
        </button>
      )}
    </div>
  )
}

export function FilterBar() {
  const { state, filters, changeFilters, view } = useViewer()
  const projects = state?.projects || []
  const workspaces = [...new Set(projects.map((project) => project.workspace))]
  const projectOptions = projects.filter((project) => filters.workspace === 'all' || project.workspace === filters.workspace)
  return (
    <div className="mb-3 grid gap-2">
      <label className="relative block">
        <MagnifyingGlassIcon className="absolute top-1/2 left-3 -translate-y-1/2 text-base text-muted" aria-hidden />
        <input
          id="searchInput"
          className="h-10 w-full border-b border-line bg-white py-2 pr-3 pl-9 text-sm outline-none transition-colors focus:border-action"
          type="search"
          placeholder="Zabbix, DNS, サーナウ"
          aria-label="検索"
          value={filters.query}
          onChange={(event) => changeFilters({ query: event.target.value })}
        />
      </label>
      <section className="grid gap-2" aria-label="task filters">
        <div className="flex flex-wrap gap-2">
          {/* Below lg only; from lg up the project list in the left column does this. */}
          <select
            id="workspaceSelect"
            className={`${SELECT} md:w-[180px] lg:hidden`}
            aria-label="workspace filter"
            value={filters.workspace}
            onChange={(event) => changeFilters({ workspace: event.target.value })}
          >
            <option value="all">All workspaces</option>
            {workspaces.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            id="projectSelect"
            className={`${SELECT} min-w-0 md:w-auto md:flex-1 lg:hidden`}
            aria-label="project filter"
            value={filters.projectFilter}
            onChange={(event) => changeFilters({ projectFilter: event.target.value })}
          >
            <option value="all">All projects</option>
            {projectOptions.map((project) => (
              <option key={project.id} value={project.id}>
                {filters.workspace === 'all' ? `${project.workspace} / ${project.title}` : project.title}
              </option>
            ))}
          </select>
          <AttributeFilters />
          <SortSelect />
          <SavedViews />
          {/* Open / All / Done / Notes applies to the tree, and Open / All / Done to the table (tasks only). The board
              shows every status as columns, and the calendar shows what has a due date. */}
          <div id="typeFilters" className="grid w-full grid-cols-4 gap-1 text-sm font-bold md:ml-auto md:w-[220px]" hidden={view !== 'tasks' && view !== 'table'}>
            {FILTERS.filter((value) => view !== 'table' || value !== 'notes').map((value) => (
              <button
                key={value}
                className={`filter-button border-b-2 px-1 py-1 ${value === filters.filter ? 'border-action text-action' : 'border-transparent text-muted hover:text-action'}`}
                type="button"
                data-filter={value}
                aria-pressed={value === filters.filter}
                onClick={() => changeFilters({ filter: value })}
              >
                {FILTER_LABELS[value]}
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
