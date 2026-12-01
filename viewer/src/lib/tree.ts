import type { Filter, FoundNode, Item, Project } from '../types'
import { ACTION_KINDS } from './constants'
import type { DueFilter, PriorityFilter } from './filters'
import { todayDateString } from './format'

export function findNode(projects: Project[], itemId: string): FoundNode | null {
  for (const project of projects) {
    const stack: { items: Item[]; parent: Item | null }[] = [{ items: project.items, parent: null }]
    while (stack.length) {
      const { items, parent } = stack.pop()!
      const index = items.findIndex((entry) => entry.id === itemId)
      if (index >= 0) return { project, item: items[index], parent, siblings: items, index }
      items.forEach((entry) => stack.push({ items: entry.children || [], parent: entry }))
    }
  }
  return null
}

export function openTaskCount(items: Item[]): number {
  return items.reduce(
    (count, item) => count + (ACTION_KINDS.has(item.kind) && item.type === 'open' ? 1 : 0) + openTaskCount(item.children || []),
    0,
  )
}

export function matchesQuery(project: Project, item: Item, query: string): boolean {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return true
  return [project.workspace, project.title, project.id, item.title, item.due, item.id, item.parentId, ...(item.tags || []).map((tag) => `#${tag} ${tag}`)]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .includes(normalized)
}

// Priority / label / due narrow the tasks the way Todoist filters do (docs/spec/filters.md).
export interface AttributeFilter {
  priority: PriorityFilter
  tag: string
  due: DueFilter
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

export function matchesAttributes(item: Item, { priority, tag, due }: AttributeFilter): boolean {
  if (priority === 'all' && tag === 'all' && due === 'all') return true
  if (!ACTION_KINDS.has(item.kind)) return false
  if (priority !== 'all' && (item.priority || 'normal') !== priority) return false
  if (tag !== 'all' && !(item.tags || []).includes(tag)) return false
  if (due !== 'all') {
    const today = todayDateString()
    const value = item.due || ''
    if (due === 'none') return !value
    if (!value) return false
    // A finished task is never overdue or due soon.
    if (item.type !== 'open') return false
    if (due === 'overdue') return value < today
    if (due === 'today') return value <= today
    if (due === 'week') return value <= addDays(today, 6)
  }
  return true
}

export interface TreeFilter extends AttributeFilter {
  filter: Filter
  query: string
  // Items toggled in this view stay visible until the filters change, so rows do not shift under the cursor.
  keep: Set<string>
}

function shouldShow(project: Project, item: Item, options: TreeFilter): boolean {
  const { filter, query, keep } = options
  if (keep.has(item.id)) return true
  if (filter === 'open' && item.type !== 'open') return false
  if (filter === 'done' && item.type !== 'done') return false
  if (filter === 'notes' && item.type !== 'note') return false
  return matchesQuery(project, item, query) && matchesAttributes(item, options)
}

// A parent stays when any descendant matches; every child of a matching item stays.
export function filterItemTree(project: Project, items: Item[], options: TreeFilter, includeAll = false): Item[] {
  return items.flatMap((item) => {
    const selfVisible = includeAll || shouldShow(project, item, options)
    const children = filterItemTree(project, item.children || [], options, selfVisible)
    return selfVisible || children.length ? [{ ...item, children }] : []
  })
}

export interface BoardCard {
  project: Project
  item: Item
  parent: Item | null
  openChildren: number
  totalChildren: number
}

// The board flattens the hierarchy, so each card carries its parent and child counts (docs/spec/board.md).
export function boardCards(projects: Project[], query: string, attributes: AttributeFilter): BoardCard[] {
  const cards: BoardCard[] = []
  const walk = (project: Project, items: Item[], parent: Item | null) => {
    items.forEach((item) => {
      if (ACTION_KINDS.has(item.kind) && matchesQuery(project, item, query) && matchesAttributes(item, attributes)) {
        const actionChildren = (item.children || []).filter((child) => ACTION_KINDS.has(child.kind))
        cards.push({
          project,
          item,
          parent,
          openChildren: actionChildren.filter((child) => child.type === 'open').length,
          totalChildren: actionChildren.length,
        })
      }
      walk(project, item.children || [], item)
    })
  }
  projects.forEach((project) => walk(project, project.items, null))
  return cards
}

// Every label already used anywhere, sorted, for the label filter and the edit dialog's suggestions.
export function collectTags(projects: Project[]): string[] {
  const tags = new Set<string>()
  const walk = (items: Item[]) =>
    items.forEach((entry) => {
      ;(entry.tags || []).forEach((tag) => tags.add(tag))
      walk(entry.children || [])
    })
  projects.forEach((project) => walk(project.items))
  return [...tags].sort((a, b) => a.localeCompare(b, 'ja'))
}
