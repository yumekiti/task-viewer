import type { Item } from '../types'
import { STATUS_LABELS } from './constants'

export function plainText(value: unknown): string {
  return String(value || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim()
}

export function todayDateString(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' })
}

export function formatDate(value: unknown): string {
  return String(value || '').replaceAll('-', '/')
}

function dayNumber(value: string): number {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return NaN
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000)
}

export function relativeDueLabel(value: unknown): string {
  const diff = dayNumber(String(value || '')) - dayNumber(todayDateString())
  if (!Number.isFinite(diff)) return ''
  if (diff < 0) return `${Math.abs(diff)}日前`
  if (diff === 0) return '今日'
  if (diff === 1) return '明日'
  return `あと${diff}日`
}

// A status other than plain open/done is shown by name, so waiting or blocked work is not hidden as "open".
// Overdue is spelled out ("期限切れ"), never shown by color alone.
export function isOverdue(item: Item): boolean {
  return Boolean(item.due) && item.type === 'open' && String(item.due) < todayDateString()
}

// Due within the next three days (today included) and not finished, as Trello flags "due soon".
export const DUE_SOON_DAYS = 3
export function isDueSoon(item: Item): boolean {
  if (!item.due || item.type !== 'open') return false
  const diff = dayNumber(String(item.due)) - dayNumber(todayDateString())
  return diff >= 0 && diff <= DUE_SOON_DAYS
}

// The words carry the meaning; the color only repeats it (docs/policies/ui-priority.md).
export function dueText(item: Item): string {
  if (isOverdue(item)) return `${formatDate(item.due)} 期限切れ`
  if (isDueSoon(item)) return `${formatDate(item.due)}（${relativeDueLabel(item.due)}）`
  return formatDate(item.due)
}

export function hasNamedStatus(item: Item): boolean {
  return item.type !== 'note' && Boolean(item.status) && !['open', 'done'].includes(item.status)
}

// Labels in Japanese next to a state icon (StatusControl). The AI / CLI output keeps its fixed words
// (open / done / note), which AI sessions read (docs/spec/task-cli.md).
export function statusLabel(item: Item, openLabel?: string): string {
  if (item.type === 'note') return 'メモ'
  if (hasNamedStatus(item)) return STATUS_LABELS[item.status] || item.status
  if (item.type === 'done') return STATUS_LABELS[item.status] || '完了'
  if (isOverdue(item)) return '期限切れ'
  return openLabel ?? (item.due ? formatDate(item.due) : '未着手')
}

export function duePillClass(item: Item): string {
  if (!item.due) return ''
  if (item.type === 'done') return 'rounded-full bg-doneSoft px-2 py-0.5 text-xs font-bold text-done'
  const today = todayDateString()
  if (item.due < today) return 'rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-red-700'
  if (isDueSoon(item)) return 'rounded-full bg-warnSoft px-2 py-0.5 text-xs font-bold text-warn'
  return 'rounded-full bg-doneSoft px-2 py-0.5 text-xs font-bold text-done'
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Titles imported from Markdown often start with their due date; the date is shown separately.
function withoutLeadingDue(item: Item): string {
  const title = String(item?.title || '').trim()
  if (!item?.due) return title
  return title
    .replace(new RegExp(`^${escapeRegExp(formatDate(item.due))}\\s*`), '')
    .replace(new RegExp(`^${escapeRegExp(item.due)}\\s*`), '')
    .trim()
}

export function displayRawTitle(item: Item, stripDue = false): string {
  const title = String(item?.title || '').trim()
  if (!stripDue || !item?.due) return title
  return withoutLeadingDue(item) || title
}

// A schedule entry such as "2026/12/10" under "障害対応" says nothing on its own. Where the hierarchy
// is flattened (nearby list, board), such rows borrow the parent's title instead.
export function isDueOnlyTitle(item: Item): boolean {
  return Boolean(item?.due) && withoutLeadingDue(item) === ''
}

export function sanitizeHref(value: string): string {
  const href = value.trim()
  return /^(https?:\/\/|\/)/.test(href) ? href : ''
}

// "12/10" this year, "2027/1/14" otherwise (no leading zeros): for short near-term lists where the year
// rarely matters and the width is tight.
export function shortDate(value: unknown): string {
  const [year, month, day] = String(value || '').split('-')
  if (!year || !month || !day) return formatDate(value)
  const short = `${Number(month)}/${Number(day)}`
  return year === todayDateString().slice(0, 4) ? short : `${year}/${short}`
}

// Whole days from today to a YYYY-MM-DD date (negative when it is in the past).
export function daysUntil(value: unknown): number {
  return dayNumber(String(value || '')) - dayNumber(todayDateString())
}
