import type { Filter, FoundNode, Item, Project } from '../types'
import { ACTION_KINDS } from './constants'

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
  return [project.workspace, project.title, project.id, item.title, item.due, item.id, item.parentId]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .includes(normalized)
}

export interface TreeFilter {
  filter: Filter
  query: string
  // Items toggled in this view stay visible until the filters change, so rows do not shift under the cursor.
  keep: Set<string>
}

function shouldShow(project: Project, item: Item, { filter, query, keep }: TreeFilter): boolean {
  if (keep.has(item.id)) return true
  if (filter === 'open' && item.type !== 'open') return false
  if (filter === 'done' && item.type !== 'done') return false
  if (filter === 'notes' && item.type !== 'note') return false
  return matchesQuery(project, item, query)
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
export function boardCards(projects: Project[], query: string): BoardCard[] {
  const cards: BoardCard[] = []
  const walk = (project: Project, items: Item[], parent: Item | null) => {
    items.forEach((item) => {
      if (ACTION_KINDS.has(item.kind) && matchesQuery(project, item, query)) {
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
