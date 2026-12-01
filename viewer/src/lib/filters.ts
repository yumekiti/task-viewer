import type { Filter } from '../types'

// Search, workspace/project, Open/All/Done/Notes and the priority / label / due filters survive
// reloads (README "Viewer"). Version 2 added priority, tag and due.
const PERSISTED_FILTERS_KEY = 'task-viewer.filters.v2'
const LEGACY_FILTERS_KEY = 'task-viewer.filters.v1'
const FILTER_VALUES = new Set<Filter>(['open', 'all', 'done', 'notes'])

export type PriorityFilter = 'all' | 'high' | 'normal' | 'low'
export type DueFilter = 'all' | 'overdue' | 'today' | 'week' | 'none'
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
}

export const DEFAULT_FILTERS: Filters = { filter: 'open', query: '', workspace: 'all', projectFilter: 'all', priority: 'all', tag: 'all', due: 'all' }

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
  }
}

export function saveFilters(filters: Filters): void {
  try {
    localStorage.setItem(PERSISTED_FILTERS_KEY, JSON.stringify(filters))
  } catch {
    // Storage can be unavailable in private browsing or restricted browser contexts.
  }
}
