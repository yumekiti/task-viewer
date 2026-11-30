import type { Filter } from '../types'

// Search, workspace/project and Open/All/Done/Notes survive reloads (README "Viewer").
const PERSISTED_FILTERS_KEY = 'task-viewer.filters.v1'
const FILTER_VALUES = new Set<Filter>(['open', 'all', 'done', 'notes'])

export interface Filters {
  filter: Filter
  query: string
  workspace: string
  projectFilter: string
}

export const DEFAULT_FILTERS: Filters = { filter: 'open', query: '', workspace: 'all', projectFilter: 'all' }

export function readSavedFilters(): Filters {
  let saved: Record<string, unknown>
  try {
    saved = JSON.parse(localStorage.getItem(PERSISTED_FILTERS_KEY) || '{}')
  } catch {
    saved = {}
  }
  const text = (value: unknown, fallback: string) => (typeof value === 'string' && value ? value : fallback)
  return {
    filter: FILTER_VALUES.has(saved.filter as Filter) ? (saved.filter as Filter) : DEFAULT_FILTERS.filter,
    query: typeof saved.query === 'string' ? saved.query : DEFAULT_FILTERS.query,
    workspace: text(saved.workspace, DEFAULT_FILTERS.workspace),
    projectFilter: text(saved.projectFilter, DEFAULT_FILTERS.projectFilter),
  }
}

export function saveFilters(filters: Filters): void {
  try {
    localStorage.setItem(PERSISTED_FILTERS_KEY, JSON.stringify(filters))
  } catch {
    // Storage can be unavailable in private browsing or restricted browser contexts.
  }
}
