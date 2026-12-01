import type { Filter } from '../types'

// Search, workspace/project, Open/All/Done/Notes and the priority / label / due filters survive
// reloads (README "Viewer"). Version 2 added priority, tag and due.
const PERSISTED_FILTERS_KEY = 'task-viewer.filters.v2'
const LEGACY_FILTERS_KEY = 'task-viewer.filters.v1'
const FILTER_VALUES = new Set<Filter>(['open', 'all', 'done', 'notes'])

export type PriorityFilter = 'all' | 'high' | 'normal' | 'low'
export type DueFilter = 'all' | 'overdue' | 'today' | 'week' | 'none'
export type SortOrder = 'due' | 'priority' | 'updated' | 'manual'
const SORT_VALUES = new Set<SortOrder>(['due', 'priority', 'updated', 'manual'])
export const SORT_LABELS: Record<SortOrder, string> = { due: '期限が近い順', priority: '優先度が高い順', updated: '更新が新しい順', manual: 'ツリーの順（手で並べた順）' }
const PRIORITY_VALUES = new Set<PriorityFilter>(['all', 'high', 'normal', 'low'])
const DUE_VALUES = new Set<DueFilter>(['all', 'overdue', 'today', 'week', 'none'])

export const DUE_FILTER_LABELS: Record<DueFilter, string> = {
  all: 'すべての期限',
  overdue: '期限切れ',
  today: '今日まで',
  week: '7日以内',
  none: '期限なし',
}

export interface Filters {
  filter: Filter
  query: string
  workspace: string
  projectFilter: string
  priority: PriorityFilter
  tag: string
  due: DueFilter
  // Order of cards inside each board column; the tree keeps its hand-made order (docs/spec/filters.md).
  sort: SortOrder
}

export const DEFAULT_FILTERS: Filters = { filter: 'open', query: '', workspace: 'all', projectFilter: 'all', priority: 'all', tag: 'all', due: 'all', sort: 'due' }

// True when priority, label or due narrows the tasks (these only match tasks, never notes).
export function hasAttributeFilter(filters: Filters): boolean {
  return filters.priority !== 'all' || filters.tag !== 'all' || filters.due !== 'all'
}

export function readSavedFilters(): Filters {
  let saved: Record<string, unknown>
  try {
    saved = JSON.parse(localStorage.getItem(PERSISTED_FILTERS_KEY) || localStorage.getItem(LEGACY_FILTERS_KEY) || '{}')
  } catch {
    saved = {}
  }
  const text = (value: unknown, fallback: string) => (typeof value === 'string' && value ? value : fallback)
  return {
    filter: FILTER_VALUES.has(saved.filter as Filter) ? (saved.filter as Filter) : DEFAULT_FILTERS.filter,
    query: typeof saved.query === 'string' ? saved.query : DEFAULT_FILTERS.query,
    workspace: text(saved.workspace, DEFAULT_FILTERS.workspace),
    projectFilter: text(saved.projectFilter, DEFAULT_FILTERS.projectFilter),
    priority: PRIORITY_VALUES.has(saved.priority as PriorityFilter) ? (saved.priority as PriorityFilter) : DEFAULT_FILTERS.priority,
    tag: text(saved.tag, DEFAULT_FILTERS.tag),
    due: DUE_VALUES.has(saved.due as DueFilter) ? (saved.due as DueFilter) : DEFAULT_FILTERS.due,
    sort: SORT_VALUES.has(saved.sort as SortOrder) ? (saved.sort as SortOrder) : DEFAULT_FILTERS.sort,
  }
}

export function saveFilters(filters: Filters): void {
  try {
    localStorage.setItem(PERSISTED_FILTERS_KEY, JSON.stringify(filters))
  } catch {
    // Storage can be unavailable in private browsing or restricted browser contexts.
  }
}

// Named views: the current filters and sort saved under a name, like GitHub Projects views or Todoist
// filters. Kept in this browser only (docs/spec/filters.md).
const SAVED_VIEWS_KEY = 'task-viewer.views.v1'

export interface SavedView {
  name: string
  filters: Filters
}

export function readSavedViews(): SavedView[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_VIEWS_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((entry) => entry && typeof entry.name === 'string' && entry.name.trim() && entry.filters && typeof entry.filters === 'object')
      .map((entry) => ({ name: entry.name.trim(), filters: { ...DEFAULT_FILTERS, ...entry.filters } }))
  } catch {
    return []
  }
}

export function writeSavedViews(views: SavedView[]): boolean {
  try {
    localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views))
    return true
  } catch {
    return false
  }
}

export function sameFilters(a: Filters, b: Filters): boolean {
  return (Object.keys(DEFAULT_FILTERS) as (keyof Filters)[]).every((key) => a[key] === b[key])
}
