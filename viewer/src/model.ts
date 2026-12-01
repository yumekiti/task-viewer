import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { fetchRevision, fetchTaskState, postContext, postOperations, type LoadProblem } from './api'
import { MAX_SELECTIONS, REFRESH_INTERVAL_MS } from './lib/constants'
import { DEFAULT_FILTERS, readSavedFilters, saveFilters, type Filters } from './lib/filters'
import { plainText } from './lib/format'
import { findNode } from './lib/tree'
import type { FoundNode, Operation, Project, Selection, TaskState, TodayItem, View } from './types'

export interface StatusMessage {
  text: string
  tone: 'ok' | 'warn'
  undo?: () => unknown
  // A new id per message, so the undo button is re-enabled for each new message.
  id: number
}

export type DialogState = { kind: 'item'; found: FoundNode } | { kind: 'project'; project: Project | null } | null

// Nearby-list rows toggled in place: id -> the row as it was and its position (see todayRows).
export type TodayKept = Map<string, { item: TodayItem; index: number }>

const VIEWS: View[] = ['tasks', 'board', 'calendar', 'table']

function viewFromHash(): View {
  const view = location.hash.replace('#', '') as View
  return VIEWS.includes(view) ? view : 'tasks'
}

function sameSelection(entry: Selection, projectId: string, itemId: string): boolean {
  return entry.projectId === projectId && (entry.itemId || '') === (itemId || '')
}

// A restored or current filter can point at a workspace or project that no longer exists.
function normalizeFilters(filters: Filters, projects: Project[]): Filters {
  let { workspace, projectFilter } = filters
  if (workspace !== 'all' && !projects.some((project) => project.workspace === workspace)) workspace = 'all'
  if (projectFilter !== 'all') {
    const selected = projects.find((project) => project.id === projectFilter)
    if (!selected || (workspace !== 'all' && selected.workspace !== workspace)) projectFilter = 'all'
  }
  return workspace === filters.workspace && projectFilter === filters.projectFilter ? filters : { ...filters, workspace, projectFilter }
}

// Which side columns are collapsed: the project list (nav) and the nearby list.
export interface SideState {
  nav: boolean
  nearby: boolean
}
const SIDES_KEY = 'task-viewer.layout.v1'

function readSides(): SideState {
  try {
    const value = JSON.parse(localStorage.getItem(SIDES_KEY) || '{}')
    return { nav: value.nav === true, nearby: value.nearby === true }
  } catch {
    return { nav: false, nearby: false }
  }
}

export function useViewerModel() {
  const [state, setStateValue] = useState<TaskState | null>(null)
  const [loadProblem, setLoadProblem] = useState<LoadProblem | null>(null)
  const [filters, setFilters] = useState<Filters>(readSavedFilters)
  const [view, setViewValue] = useState<View>(viewFromHash)
  // Items toggled in this view stay visible until the filters change, so rows do not shift under the cursor.
  const [keep, setKeep] = useState<Set<string>>(() => new Set())
  const [todayKept, setTodayKept] = useState<TodayKept>(() => new Map())
  const [pending, setPending] = useState<Set<string>>(() => new Set())
  const [status, setStatus] = useState<StatusMessage | null>(null)
  const [addFormOpen, setAddFormOpen] = useState(false)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [showAllDone, setShowAllDone] = useState(false)
  // The Item shown in the detail panel (docs/spec/detail-panel.md), or null when it is closed.
  const [detailId, setDetailId] = useState<string | null>(null)
  // Side columns the user collapsed (docs/policies/ui-priority.md), kept in this browser.
  const [sides, setSides] = useState<SideState>(readSides)
  // Selectors tried in order after the next render; the first match gets focus.
  const [focusRequest, setFocusRequest] = useState<string[] | null>(null)

  // Actions read the latest state through refs, so they can be created once.
  const stateRef = useRef<TaskState | null>(null)
  const writesInFlight = useRef(0)
  const dragging = useRef(false)
  // True while the server cannot be reached; cleared by the next successful load.
  const connectionLost = useRef(false)
  const dialogOpener = useRef<Element | null>(null)

  const actions = useMemo(() => {
    let statusId = 0

    function commit(next: TaskState) {
      stateRef.current = next
      setStateValue(next)
    }

    function showStatus(text: string, tone: 'ok' | 'warn', undo?: () => unknown) {
      statusId += 1
      setStatus({ text, tone, undo, id: statusId })
    }

    function focus(...selectors: string[]) {
      setFocusRequest(selectors)
    }

    function markConnectionLost(problem: LoadProblem) {
      if (connectionLost.current) return
      connectionLost.current = true
      showStatus(
        problem.kind === 'unreachable'
          ? 'サーバーに接続できません。表示は最後に読み込んだ内容です。docker compose up -d api で起動すると、自動で読み込み直します。'
          : `タスクを読み込めませんでした（${problem.message}）。表示は最後に読み込んだ内容です。`,
        'warn',
      )
    }

    // Before the first successful load there is nothing to keep, so the failure fills the page.
    // After that, the last content stays on screen and the header explains what happened.
    async function loadState() {
      const result = await fetchTaskState()
      if ('problem' in result) {
        if (stateRef.current) markConnectionLost(result.problem)
        else setLoadProblem(result.problem)
        return
      }
      if (connectionLost.current) {
        connectionLost.current = false
        showStatus('サーバーとの接続が戻りました。最新の内容を表示しています。', 'ok')
      }
      commit(result.state)
      setLoadProblem(null)
      setFilters((previous) => normalizeFilters(previous, result.state.projects))
    }

    async function trackWrite<T>(request: Promise<T>): Promise<T> {
      writesInFlight.current += 1
      try {
        return await request
      } finally {
        writesInFlight.current -= 1
      }
    }

    function post(operations: Operation[]) {
      return trackWrite(postOperations(stateRef.current?.revision ?? 0, operations))
    }

    // Sends operations, reloads, and reports problems. Returns the API result on success, otherwise null.
    async function applyOperations(operations: Operation[], reportError?: (text: string) => void) {
      const report = (text: string) => (reportError ? reportError(text) : showStatus(text, 'warn'))
      const response = await post(operations).catch(() => null)
      if (!response) {
        report('サーバーに接続できませんでした。')
        return null
      }
      if (response.status === 412) {
        await loadState()
        report('ほかの場所で更新されていたため、最新の内容を読み込みました。内容を確かめて、もう一度操作してください。')
        return null
      }
      const body = await response.json().catch(() => ({}))
      if (!response.ok) {
        report(`更新できませんでした: ${body.message || response.status}`)
        return null
      }
      await loadState()
      return body as { created?: string[]; revision: number }
    }

    function selections(): Selection[] {
      return stateRef.current?.context?.selections || []
    }

    async function saveSelections(next: Selection[]) {
      const current = stateRef.current
      if (!current) return
      const previousContext = current.context
      commit({ ...current, context: { ...current.context, selections: next } })
      const response = await trackWrite(
        postContext(next, current.context?.mode || 'focus', current.context?.scope || 'item-subtree'),
      ).catch(() => null)
      if (!response || !response.ok) {
        if (stateRef.current) commit({ ...stateRef.current, context: previousContext })
        showStatus('選択を保存できませんでした。もう一度チェックしてください。', 'warn')
        return
      }
      const contextState = await response.json()
      if (!stateRef.current) return
      commit({
        ...stateRef.current,
        context: contextState.context,
        selections: contextState.selections,
        validation: contextState.validation,
        summary: contextState.summary,
        today: contextState.today,
        addTarget: contextState.addTarget,
      })
    }

    function toggleSelection(projectId: string, itemId: string, checked: boolean) {
      const others = selections().filter((entry) => !sameSelection(entry, projectId, itemId))
      const next = checked ? [...others, { projectId, itemId }] : others
      saveSelections(next.slice(0, MAX_SELECTIONS))
    }

    // Completion is toggled from the status label on the left. The checkbox on the right is
    // reserved for the AI selection, so the two are never confused (docs/spec/current-context.md).
    async function toggleCompletion(itemId: string, done: boolean, title: string, region = '') {
      const current = stateRef.current
      if (!current) return
      const operation = done ? { op: 'reopen_item', id: itemId } : { op: 'complete_item', id: itemId }
      setKeep((previous) => new Set(previous).add(itemId))
      const todayIndex = current.today.findIndex((entry) => entry.id === itemId)
      if (todayIndex >= 0) {
        setTodayKept((previous) =>
          previous.has(itemId) ? previous : new Map(previous).set(itemId, { item: { ...current.today[todayIndex] }, index: todayIndex }),
        )
      }
      setPending((previous) => new Set(previous).add(itemId))
      const finish = () =>
        setPending((previous) => {
          const next = new Set(previous)
          next.delete(itemId)
          return next
        })
      const response = await post([operation]).catch(() => null)
      if (!response) {
        finish()
        showStatus('サーバーに接続できませんでした。', 'warn')
        return
      }
      if (response.status === 412) {
        await loadState()
        finish()
        showStatus('ほかの場所で更新されていたため、最新の内容を読み込みました。もう一度操作してください。', 'warn')
        return
      }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        finish()
        showStatus(`更新できませんでした: ${body.message || response.status}`, 'warn')
        return
      }
      const body = await response.json().catch(() => ({}))
      // Completing a recurring task creates its next occurrence (docs/spec/task-store.md "Recurrence");
      // undo reopens this one and removes that new one together.
      const created: string[] = body.created || []
      await loadState()
      finish()
      if (created.length) {
        showStatus(`「${title}」を完了にしました。次の回を作りました。`, 'ok', async () => {
          const undone = await applyOperations([{ op: 'reopen_item', id: itemId }, ...created.map((id) => ({ op: 'delete_item', id }))])
          if (undone) showStatus(`「${title}」を未完了に戻し、作った次の回を消しました。`, 'ok')
        })
      } else {
        showStatus(done ? `「${title}」を未完了に戻しました。` : `「${title}」を完了にしました。`, 'ok', () =>
          toggleCompletion(itemId, !done, title, region),
        )
      }
      const button = `.status-toggle[data-item-id="${CSS.escape(itemId)}"]`
      focus(...(region ? [`${region} ${button}`] : []), button, '#undoStatus')
    }

    // Moving a card changes its status. The store applies the same rules as anywhere else
    // (completed date when entering done, cleared when leaving it).
    async function moveItem(itemId: string, fromStatus: string, toStatus: string, title: string, label: string, fromLabel: string) {
      if (fromStatus === toStatus) return
      const response = await post([{ op: 'update_item', id: itemId, status: toStatus }]).catch(() => null)
      if (!response) {
        showStatus('サーバーに接続できませんでした。', 'warn')
        return
      }
      if (response.status === 412) {
        await loadState()
        showStatus('ほかの場所で更新されていたため、最新の内容を読み込みました。もう一度操作してください。', 'warn')
        return
      }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        showStatus(`移動できませんでした: ${body.message || response.status}`, 'warn')
        return
      }
      const created: string[] = (await response.json().catch(() => ({}))).created || []
      await loadState()
      if (created.length) {
        showStatus(`「${title}」を「${label}」に移しました。次の回を作りました。`, 'ok', async () => {
          const undone = await applyOperations([{ op: 'update_item', id: itemId, status: fromStatus }, ...created.map((id) => ({ op: 'delete_item', id }))])
          if (undone) showStatus(`「${title}」を「${fromLabel}」に戻し、作った次の回を消しました。`, 'ok')
        })
      } else {
        showStatus(`「${title}」を「${label}」に移しました。`, 'ok', () => moveItem(itemId, toStatus, fromStatus, title, fromLabel, label))
      }
      focus(`.board-move[data-item-id="${CSS.escape(itemId)}"]`)
    }

    // Hand-made order among siblings (docs/spec/editing.md "並べ替え"). At the top of a Project the tree
    // shows tasks and notes in separate sections, so a move only passes items of the same group.
    function visibleSiblings(itemId: string) {
      const found = stateRef.current && findNode(stateRef.current.projects, itemId)
      if (!found) return null
      const isNote = found.item.type === 'note'
      const siblings = found.parent ? found.siblings : found.siblings.filter((entry) => (entry.type === 'note') === isNote)
      return { found, siblings }
    }

    async function placeSibling(itemId: string, targetId: string, place: 'before' | 'after') {
      const located = visibleSiblings(itemId)
      if (!located || itemId === targetId) return
      const { found, siblings } = located
      if (!siblings.some((entry) => entry.id === targetId)) return
      const all = found.siblings
      const index = all.findIndex((entry) => entry.id === itemId)
      const restore = index > 0 ? { after: all[index - 1].id } : 'first'
      const title = plainText(found.item.title)
      const result = await applyOperations([{ op: 'move_item', id: itemId, position: { [place]: targetId } }])
      if (!result) return
      showStatus(`「${title}」の順番を変えました。`, 'ok', () =>
        applyOperations([{ op: 'move_item', id: itemId, position: restore }]).then((done) => done && showStatus('順番を元に戻しました。', 'ok')),
      )
    }

    function moveSibling(itemId: string, step: -1 | 1) {
      const located = visibleSiblings(itemId)
      if (!located) return
      const index = located.siblings.findIndex((entry) => entry.id === itemId)
      const target = located.siblings[index + step]
      if (!target) {
        showStatus(step < 0 ? 'これ以上は上に動かせません。' : 'これ以上は下に動かせません。', 'warn')
        return
      }
      return placeSibling(itemId, target.id, step < 0 ? 'before' : 'after')
    }

    function openItemDialog(itemId: string) {
      const found = stateRef.current && findNode(stateRef.current.projects, itemId)
      if (!found) return
      dialogOpener.current = document.activeElement
      setDialog({ kind: 'item', found })
    }

    function openProjectDialog(projectId: string | null) {
      const project = projectId ? stateRef.current?.projects.find((entry) => entry.id === projectId) || null : null
      dialogOpener.current = document.activeElement
      setDialog({ kind: 'project', project })
    }

    function closeDialog(focusSelector?: string) {
      setDialog(null)
      const opener = dialogOpener.current as HTMLElement | null
      requestAnimationFrame(() => {
        const target = (focusSelector && document.querySelector<HTMLElement>(focusSelector)) || opener
        target?.focus?.({ preventScroll: true })
      })
    }

    function clearKept() {
      setKeep(new Set())
      setTodayKept(new Map())
    }

    function changeFilters(patch: Partial<Filters>) {
      clearKept()
      setFilters((previous) => normalizeFilters({ ...previous, ...patch }, stateRef.current?.projects || []))
    }

    function clearFilters() {
      clearKept()
      // The sort order is how cards are arranged, not a filter, so it survives.
      setFilters((previous) => ({ ...DEFAULT_FILTERS, filter: 'all', sort: previous.sort }))
      focus('#searchInput')
    }

    function setView(next: View) {
      const value = VIEWS.includes(next) ? next : 'tasks'
      if (location.hash !== `#${value}`) history.replaceState(null, '', `#${value}`)
      setViewValue(value)
    }

    async function checkForUpdates() {
      if (document.hidden) return
      if (!stateRef.current) {
        // The first load failed (server down at start): keep trying until it works.
        await loadState()
        return
      }
      if (writesInFlight.current > 0 || dragging.current) return
      // A re-render could close an open select, so wait while one has focus.
      if (document.activeElement?.matches?.('select')) return
      // Do not risk disturbing the add form while the user is typing in it.
      if (document.querySelector<HTMLInputElement>('#addTitle')?.value) return
      if (document.querySelector<HTMLDialogElement>('#editDialog')?.open) return
      const latest = await fetchRevision()
      if (!latest) {
        markConnectionLost({ kind: 'unreachable' })
        return
      }
      if (writesInFlight.current > 0) return
      if (connectionLost.current) {
        await loadState()
        return
      }
      const sameTasks = latest.revision === stateRef.current.revision
      const sameContext = (latest.contextUpdatedAt || '') === (stateRef.current.context?.updatedAt || '')
      if (sameTasks && sameContext) return
      await loadState()
    }

    return {
      loadState,
      showStatus,
      focus,
      post,
      applyOperations,
      saveSelections,
      toggleSelection,
      toggleCompletion,
      moveItem,
      placeSibling,
      moveSibling,
      openItemDialog,
      openProjectDialog,
      closeDialog,
      changeFilters,
      clearFilters,
      setView,
      checkForUpdates,
      setDragging: (value: boolean) => {
        dragging.current = value
      },
      setKeep,
    }
  }, [])

  useEffect(() => {
    actions.loadState()
    const timer = setInterval(actions.checkForUpdates, REFRESH_INTERVAL_MS)
    const onVisibility = () => {
      if (!document.hidden) actions.checkForUpdates()
    }
    const onHash = () => actions.setView(viewFromHash())
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('hashchange', onHash)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('hashchange', onHash)
    }
  }, [actions])

  useEffect(() => {
    if (state) saveFilters(filters)
  }, [filters, state])

  useEffect(() => {
    if (!focusRequest) return
    for (const selector of focusRequest) {
      const target = document.querySelector<HTMLElement>(selector)
      if (target) {
        target.focus({ preventScroll: true })
        break
      }
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot request, cleared after use
    setFocusRequest(null)
  }, [focusRequest, state])

  const selections = state?.context?.selections || []

  return {
    ...actions,
    state,
    loadProblem,
    filters,
    view,
    keep,
    todayKept,
    pending,
    status,
    addFormOpen,
    setAddFormOpen,
    dialog,
    showAllDone,
    detailId,
    sides,
    toggleSide: (side: keyof SideState) =>
      setSides((previous) => {
        const next = { ...previous, [side]: !previous[side] }
        try {
          localStorage.setItem(SIDES_KEY, JSON.stringify(next))
        } catch {
          // Storage may be unavailable; the column still collapses until the page is reloaded.
        }
        return next
      }),
    setDetailId,
    setShowAllDone,
    selections,
    isSelected: (projectId: string, itemId = '') => selections.some((entry) => sameSelection(entry, projectId, itemId)),
  }
}

export type ViewerModel = ReturnType<typeof useViewerModel>

export const ViewerContext = createContext<ViewerModel | null>(null)

export function useViewer(): ViewerModel {
  const model = useContext(ViewerContext)
  if (!model) throw new Error('useViewer must be used inside ViewerContext')
  return model
}
