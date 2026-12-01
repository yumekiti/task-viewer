// Shapes returned by GET /api/task-state (docs/spec/task-api.md, api/model.py).

export type ItemType = 'open' | 'done' | 'note'

export interface Item {
  id: string
  title: string
  type: ItemType
  kind: string
  status: string
  due?: string | null
  start?: string | null
  updated?: string | null
  recurrence?: string | null
  priority?: string
  tags?: string[]
  completed?: string | null
  parentId?: string | null
  children?: Item[]
}

export interface Project {
  id: string
  workspace: string
  title: string
  status?: string
  period?: string | null
  related?: string | null
  items: Item[]
}

export interface TodayItem extends Item {
  projectId: string
  projectTitle: string
  workspace: string
}

export interface Selection {
  projectId: string
  itemId?: string
}

export interface Context {
  selections: Selection[]
  mode?: string
  scope?: string
  updatedAt?: string
}

export interface AddTarget {
  ok: boolean
  projectId?: string
  projectTitle?: string
  parentId?: string | null
  parentTitle?: string | null
}

export interface TaskState {
  source?: string
  projects: Project[]
  today: TodayItem[]
  context?: Context
  addTarget?: AddTarget
  revision: number
  [key: string]: unknown
}

export type Operation = Record<string, unknown> & { op: string }

export type Filter = 'open' | 'all' | 'done' | 'notes'
export type View = 'tasks' | 'board' | 'calendar' | 'table'

export interface FoundNode {
  project: Project
  item: Item
  parent: Item | null
  siblings: Item[]
  index: number
}
