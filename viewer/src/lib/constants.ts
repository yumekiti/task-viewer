// Board columns and labels. Column rules are specified in docs/spec/board.md.
export const BOARD_COLUMNS = [
  { id: 'open', label: '未着手', statuses: ['open'] },
  { id: 'doing', label: '着手中', statuses: ['doing'] },
  { id: 'waiting', label: '待ち・ブロック', statuses: ['waiting', 'blocked', 'delegated'] },
  { id: 'verify', label: '確認', statuses: ['verify'] },
  { id: 'done', label: '完了', statuses: ['done', 'closed'] },
] as const

export type BoardColumn = (typeof BOARD_COLUMNS)[number]

export const STATUS_LABELS: Record<string, string> = {
  open: '未着手',
  doing: '着手中',
  waiting: '待ち',
  blocked: 'ブロック',
  delegated: '委任',
  verify: '確認',
  done: '完了',
  closed: 'クローズ',
}

// Three levels, as stored (docs/spec/task-store.md). Shown by name, never by color alone.
export const PRIORITY_ORDER = ['high', 'normal', 'low'] as const
export const PRIORITY_LABELS: Record<string, string> = { high: '高', normal: '普通', low: '低' }

export const ACTION_KINDS = new Set(['task', 'schedule'])
export const DONE_COLUMN_LIMIT = 8
// Soft work-in-progress guide for the doing column (docs/spec/board.md). Never blocks a move.
export const DOING_SOFT_LIMIT = 4

// Selections are the Projects/Items the user checks to tell AI sessions where they are focused.
export const MAX_SELECTIONS = 20

// Editing (docs/spec/editing.md).
export const ACTION_STATUS_ORDER = ['open', 'doing', 'waiting', 'blocked', 'delegated', 'verify', 'done', 'closed']
export const REFERENCE_STATUS_ORDER = ['context', 'waiting', 'delegated', 'verify', 'closed']
export const REFERENCE_STATUS_LABELS: Record<string, string> = {
  context: 'メモ',
  waiting: '待ち',
  delegated: '委任',
  verify: '確認',
  closed: 'クローズ',
}

export const PROJECT_STATUS_ORDER = ['active', 'not-started', 'waiting', 'blocked', 'mostly-done', 'recurring', 'low-priority', 'closed']
export const PROJECT_STATUS_LABELS: Record<string, string> = {
  active: '進行中',
  'not-started': '未着手',
  waiting: '待ち',
  blocked: 'ブロック',
  'mostly-done': 'ほぼ完了',
  recurring: '定常',
  'low-priority': '低優先',
  closed: 'クローズ',
}

// Auto-refresh: picks up changes made elsewhere (AI/CLI, other tabs). See docs/policies/ui-priority.md.
export const REFRESH_INTERVAL_MS = 5000

export const FIELD_CLASS =
  'h-9 w-full border-b border-field bg-white px-1 text-sm text-ink outline-none transition-colors focus:border-action'
