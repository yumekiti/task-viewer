// Recurrence rules as stored (docs/spec/task-store.md "Recurrence", api/recurrence.py). The viewer only
// builds them from selects and shows them as words; it never parses free text.

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type Weekday = (typeof WEEKDAYS)[number]
export const WEEKDAY_LABELS: Record<Weekday, string> = { mon: '月', tue: '火', wed: '水', thu: '木', fri: '金', sat: '土', sun: '日' }

export type RecurrenceKind = 'none' | 'daily' | 'every' | 'weekly' | 'monthly'

export interface RecurrenceForm {
  kind: RecurrenceKind
  every: number
  weekdays: Weekday[]
  monthDay: number
}

// Defaults for a new rule follow the task's due date (its weekday or day of month), or today.
export function parseRecurrence(rule: string | null | undefined, due?: string | null): RecurrenceForm {
  const anchor = due ? new Date(`${due}T00:00:00`) : new Date()
  const base: RecurrenceForm = { kind: 'none', every: 7, weekdays: [WEEKDAYS[(anchor.getDay() + 6) % 7]], monthDay: anchor.getDate() }
  if (!rule) return base
  if (rule === 'daily') return { ...base, kind: 'daily' }
  const [head, value = ''] = rule.split(':')
  if (head === 'every') return { ...base, kind: 'every', every: Number(value) || 7 }
  if (head === 'weekly') return { ...base, kind: 'weekly', weekdays: value.split(',').filter((day): day is Weekday => (WEEKDAYS as readonly string[]).includes(day)) }
  if (head === 'monthly') return { ...base, kind: 'monthly', monthDay: Number(value) || base.monthDay }
  return base
}

export function buildRecurrence(form: RecurrenceForm): string | null {
  if (form.kind === 'none') return null
  if (form.kind === 'daily') return 'daily'
  if (form.kind === 'every') return `every:${Math.min(365, Math.max(1, Math.round(form.every)))}`
  if (form.kind === 'weekly') return form.weekdays.length ? `weekly:${WEEKDAYS.filter((day) => form.weekdays.includes(day)).join(',')}` : null
  return `monthly:${Math.min(31, Math.max(1, Math.round(form.monthDay)))}`
}

export function recurrenceLabel(rule: string | null | undefined): string {
  if (!rule) return ''
  const form = parseRecurrence(rule)
  if (form.kind === 'daily') return '毎日'
  if (form.kind === 'every') return `${form.every}日ごと`
  if (form.kind === 'weekly') return `毎週 ${form.weekdays.map((day) => WEEKDAY_LABELS[day]).join('・')}`
  if (form.kind === 'monthly') return `毎月${form.monthDay}日`
  return rule
}
