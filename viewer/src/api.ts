import type { Operation, Selection, TaskState } from './types'

// Every read and write goes through the server API (docs/spec/task-api.md); the viewer never opens the database.

export type LoadProblem = { kind: 'unreachable' } | { kind: 'server'; message: string }

export async function fetchTaskState(): Promise<{ state: TaskState } | { problem: LoadProblem }> {
  let response: Response
  try {
    response = await fetch('/api/task-state', { cache: 'no-store' })
  } catch {
    return { problem: { kind: 'unreachable' } }
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    return { problem: { kind: 'server', message: body.message || `HTTP ${response.status}` } }
  }
  return { state: await response.json() }
}

export async function fetchRevision(): Promise<{ revision: number; contextUpdatedAt?: string } | null> {
  return fetch('/api/revision', { cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
}

// Full rows, including fields the tree does not carry, so undo after a delete can restore them.
export async function fetchFullTasks(): Promise<{ items: Record<string, unknown>[]; projects: Record<string, unknown>[] } | null> {
  return fetch('/api/tasks', { cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
}

export function postOperations(revision: number, operations: Operation[]): Promise<Response> {
  return fetch('/api/tasks/operations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'If-Match': `"rev-${revision}"` },
    body: JSON.stringify({ source: 'web', operations }),
  })
}

export function postContext(selections: Selection[], mode: string, scope: string): Promise<Response> {
  return fetch('/api/context', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ selections, mode, scope }),
  })
}

export interface HistoryEntry {
  revision: number
  changedAt: string
  source: string
  operations: Operation[]
}

// Changes that touched one Item, newest first (GET /api/tasks/history?item=, docs/spec/task-api.md).
export async function fetchItemHistory(itemId: string, limit = 20): Promise<HistoryEntry[] | null> {
  return fetch(`/api/tasks/history?limit=${limit}&item=${encodeURIComponent(itemId)}`, { cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => (body ? (body.entries as HistoryEntry[]) : null))
    .catch(() => null)
}
