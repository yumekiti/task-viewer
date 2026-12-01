import { ArrowDownIcon, ArrowUpIcon } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { PRIORITY_LABELS, STATUS_LABELS } from '../lib/constants'
import { duePillClass, dueText, formatDate, isDueOnlyTitle, plainText, statusLabel } from '../lib/format'
import { recurrenceLabel } from '../lib/recurrence'
import { boardCards, type BoardCard } from '../lib/tree'
import { useViewer } from '../model'
import type { Project } from '../types'
import { DetailButton, EditButton, InlineMarkdown, SelectBox, StatusControl, Title } from './controls'
import { EmptyDatabasePanel, NoMatchesPanel } from './panels'
import { hasAttributeFilter } from '../lib/filters'

// Spec: docs/spec/table.md. Like GitHub Projects' table layout: one task per row, fields as columns,
// sort by a column header and group by a field. The tree stays the place for hierarchy.

type SortKey = 'title' | 'project' | 'status' | 'priority' | 'due' | 'start' | 'updated'
type GroupKey = 'none' | 'project' | 'status' | 'priority'
interface TableSettings {
  sort: SortKey
  direction: 'asc' | 'desc'
  group: GroupKey
}

const SETTINGS_KEY = 'task-viewer.table.v1'
const DEFAULT_SETTINGS: TableSettings = { sort: 'due', direction: 'asc', group: 'none' }
const STATUS_ORDER = ['doing', 'open', 'waiting', 'blocked', 'delegated', 'verify', 'done', 'closed']
const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 }
const GROUP_LABELS: Record<GroupKey, string> = { none: 'グループなし', project: 'Projectごと', status: '状態ごと', priority: '優先度ごと' }

function readSettings(): TableSettings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }
  } catch {
    return DEFAULT_SETTINGS
  }
}

function titleOf({ item, parent }: BoardCard): string {
  return isDueOnlyTitle(item) && parent ? `${plainText(parent.title)} ${formatDate(item.due)}` : plainText(item.title)
}

// Empty values sort last in both directions, so the rows that have the field stay on top.
function value(card: BoardCard, key: SortKey): string | number | null {
  const { item, project } = card
  if (key === 'title') return titleOf(card)
  if (key === 'project') return `${project.workspace} ${project.title}`
  if (key === 'status') return STATUS_ORDER.indexOf(item.status)
  if (key === 'priority') return PRIORITY_RANK[item.priority || 'normal'] ?? 1
  return item[key] || null
}

function compare(a: BoardCard, b: BoardCard, settings: TableSettings): number {
  const left = value(a, settings.sort)
  const right = value(b, settings.sort)
  if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1
  const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), 'ja')
  return settings.direction === 'asc' ? order : -order
}

function groupOf(card: BoardCard, group: GroupKey): string {
  if (group === 'project') return `${card.project.workspace} / ${card.project.title}`
  if (group === 'status') return STATUS_LABELS[card.item.status] || card.item.status
  if (group === 'priority') return `優先度 ${PRIORITY_LABELS[card.item.priority || 'normal']}`
  return ''
}

const COLUMNS: { key: SortKey | null; label: string; className: string }[] = [
  { key: 'status', label: '状態', className: 'w-28' },
  { key: 'title', label: 'タイトル', className: 'min-w-[16rem]' },
  { key: 'project', label: 'Project', className: 'w-44' },
  { key: 'priority', label: '優先度', className: 'w-20' },
  { key: 'due', label: '期限', className: 'w-44' },
  { key: 'start', label: '開始日', className: 'w-28' },
  { key: null, label: 'ラベル', className: 'w-40' },
  { key: null, label: '繰り返し', className: 'w-28' },
  { key: 'updated', label: '更新日', className: 'w-28' },
  { key: null, label: '操作', className: 'w-28' },
]

function Row({ card }: { card: BoardCard }) {
  const { item, project, parent } = card
  const done = item.type === 'done'
  return (
    <tr className={`table-row quiet-row border-t border-line align-top ${done ? 'text-done' : ''}`} data-item-id={item.id}>
      <td className="px-2 py-1.5">
        {/* The due date has its own column, so the status shows the state, not the date (GitHub Projects). */}
        <StatusControl item={item} label={statusLabel(item, '未着手')} />
      </td>
      <td className="px-2 py-1.5">
        {parent && !isDueOnlyTitle(item) && <span className="block text-xs text-muted [overflow-wrap:anywhere]">{plainText(parent.title)}</span>}
        <span className="block text-sm font-bold [overflow-wrap:anywhere]">
          {isDueOnlyTitle(item) && parent ? <InlineMarkdown text={parent.title} /> : <Title item={item} stripDue={Boolean(item.due)} />}
        </span>
      </td>
      <td className="px-2 py-1.5 text-xs [overflow-wrap:anywhere]">
        <span className="text-muted">{project.workspace} / </span>
        {project.title}
      </td>
      <td className="px-2 py-1.5 text-xs">{item.priority && item.priority !== 'normal' ? PRIORITY_LABELS[item.priority] : <span className="text-muted">普通</span>}</td>
      <td className="px-2 py-1.5">{item.due ? <span className={`whitespace-nowrap ${duePillClass(item)}`}>{dueText(item)}</span> : <span className="text-xs text-muted">なし</span>}</td>
      <td className="px-2 py-1.5 text-xs">{item.start ? formatDate(item.start) : ''}</td>
      <td className="px-2 py-1.5">
        <span className="flex flex-wrap gap-1">
          {(item.tags || []).map((tag) => (
            <span key={tag} className="rounded-full border border-line bg-white px-1.5 py-0.5 text-xs text-muted">
              #{tag}
            </span>
          ))}
        </span>
      </td>
      <td className="px-2 py-1.5 text-xs">{recurrenceLabel(item.recurrence)}</td>
      <td className="px-2 py-1.5 text-xs text-muted">{item.updated ? formatDate(item.updated) : ''}</td>
      <td className="px-2 py-1">
        <span className="flex items-center gap-0.5">
          <DetailButton item={item} />
          <EditButton item={item} />
          <SelectBox projectId={project.id} itemId={item.id} label={item.title} />
        </span>
      </td>
    </tr>
  )
}

export function Table({ projects }: { projects: Project[] }) {
  const { state, filters } = useViewer()
  const [settings, setSettings] = useState<TableSettings>(readSettings)
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      // Storage may be unavailable; the table still works with the defaults.
    }
  }, [settings])
  if (!state?.projects.length) return <EmptyDatabasePanel />

  const visible = boardCards(projects, filters.query, filters).filter(
    (card) => filters.filter === 'all' || (filters.filter === 'done' ? card.item.type === 'done' : card.item.type === 'open'),
  )
  const filtering = Boolean(filters.query.trim()) || filters.workspace !== 'all' || filters.projectFilter !== 'all' || hasAttributeFilter(filters)
  if (!visible.length && (filtering || filters.filter !== 'all')) return <NoMatchesPanel />
  const rows = [...visible].sort((a, b) => compare(a, b, settings))
  const groups = new Map<string, BoardCard[]>()
  for (const card of rows) groups.set(groupOf(card, settings.group), [...(groups.get(groupOf(card, settings.group)) || []), card])
  const groupNames = [...groups.keys()].sort((a, b) =>
    settings.group === 'status'
      ? STATUS_ORDER.findIndex((key) => STATUS_LABELS[key] === a) - STATUS_ORDER.findIndex((key) => STATUS_LABELS[key] === b)
      : settings.group === 'priority'
        ? ['優先度 高', '優先度 普通', '優先度 低'].indexOf(a) - ['優先度 高', '優先度 普通', '優先度 低'].indexOf(b)
        : a.localeCompare(b, 'ja'),
  )

  const sortBy = (key: SortKey) =>
    setSettings((previous) => ({ ...previous, sort: key, direction: previous.sort === key && previous.direction === 'asc' ? 'desc' : 'asc' }))

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>{rows.length}件（タスクだけ。メモはツリーで見る）</span>
        <label className="ml-auto flex items-center gap-1">
          グループ
          <select
            id="tableGroup"
            className="h-8 border-b border-field bg-white px-1 text-sm text-ink outline-none focus:border-action"
            value={settings.group}
            onChange={(event) => setSettings((previous) => ({ ...previous, group: event.target.value as GroupKey }))}
          >
            {(Object.keys(GROUP_LABELS) as GroupKey[]).map((key) => (
              <option key={key} value={key}>
                {GROUP_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="overflow-x-auto rounded-md border border-line bg-white">
        <table id="taskTable" className="w-full min-w-[64rem] border-collapse text-left">
          <thead className="bg-paper text-xs text-muted">
            <tr>
              {COLUMNS.map((column) => {
                const active = column.key && settings.sort === column.key
                return (
                  <th
                    key={column.label}
                    scope="col"
                    className={`px-2 py-1.5 font-bold ${column.className}`}
                    aria-sort={active ? (settings.direction === 'asc' ? 'ascending' : 'descending') : column.key ? 'none' : undefined}
                  >
                    {column.key ? (
                      <button className={`inline-flex items-center gap-0.5 hover:text-action ${active ? 'text-action' : ''}`} type="button" onClick={() => sortBy(column.key!)}>
                        {column.label}
                        {active && (settings.direction === 'asc' ? <ArrowUpIcon aria-hidden /> : <ArrowDownIcon aria-hidden />)}
                      </button>
                    ) : (
                      column.label
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          {groupNames.map((name) => (
            <tbody key={name || 'all'}>
              {name && (
                <tr className="border-t border-line bg-paper/60">
                  <th colSpan={COLUMNS.length} scope="rowgroup" className="px-2 py-1 text-left text-xs font-bold text-muted">
                    {name}（{groups.get(name)!.length}）
                  </th>
                </tr>
              )}
              {groups.get(name)!.map((card) => (
                <Row key={card.item.id} card={card} />
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  )
}
