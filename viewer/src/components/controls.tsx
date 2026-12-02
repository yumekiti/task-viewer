import {
  ArrowDownIcon,
  ArrowElbowDownRightIcon,
  ArrowUpIcon,
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  CircleHalfIcon,
  CircleIcon,
  ClockIcon,
  EyeIcon,
  NoteIcon,
  PencilSimpleIcon,
  ProhibitIcon,
  SidebarSimpleIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import type { MouseEvent } from 'react'
import { MAX_SELECTIONS, PRIORITY_LABELS } from '../lib/constants'
import { displayRawTitle, formatDate, isOverdue, plainText, sanitizeHref } from '../lib/format'
import { recurrenceLabel } from '../lib/recurrence'
import { useViewer } from '../model'
import type { Item } from '../types'

// Titles may contain Markdown links ([label](url)); only http(s) and site-relative links become anchors.
export function InlineMarkdown({ text }: { text: string }) {
  const parts: (string | { label: string; href: string })[] = []
  const pattern = /\[([^\]]+)\]\(([^)]+)\)/g
  let last = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    const href = sanitizeHref(match[2])
    parts.push(href ? { label: match[1], href } : match[1])
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return (
    <>
      {parts.map((part, index) =>
        typeof part === 'string' ? (
          part
        ) : (
          <a key={index} className="font-bold text-action underline underline-offset-2 hover:text-ink" href={part.href} target="_blank" rel="noreferrer">
            {part.label}
          </a>
        ),
      )}
    </>
  )
}

export function Title({ item, stripDue = false }: { item: Item; stripDue?: boolean }) {
  return <InlineMarkdown text={displayRawTitle(item, stripDue)} />
}

// The checkbox at the right end of each Project/Item is the AI selection (docs/spec/current-context.md).
export function SelectBox({ projectId, itemId, label }: { projectId: string; itemId: string; label: string }) {
  const { isSelected, selections, toggleSelection } = useViewer()
  const checked = isSelected(projectId, itemId)
  const atLimit = !checked && selections.length >= MAX_SELECTIONS
  return (
    <label className="inline-flex h-8 w-8 cursor-pointer items-center justify-center justify-self-end rounded-md transition-colors hover:bg-actionSoft" title="AIに伝える">
      <input
        className="context-select h-4 w-4 cursor-pointer accent-action"
        type="checkbox"
        checked={checked}
        disabled={atLimit}
        data-project-id={projectId}
        data-item-id={itemId}
        aria-label={`AIに伝える: ${plainText(label)}`}
        onChange={(event) => toggleSelection(projectId, itemId, event.target.checked)}
      />
    </label>
  )
}

const ICON_BUTTON =
  'inline-flex h-8 w-8 items-center justify-center justify-self-end rounded-md text-muted transition-colors hover:bg-actionSoft hover:text-action focus-visible:outline-2 focus-visible:outline-action'

export function EditButton({ item }: { item: Item }) {
  const { openItemDialog } = useViewer()
  const title = plainText(item.title)
  return (
    <button className={`edit-item quiet-action ${ICON_BUTTON}`} type="button" data-item-id={item.id} aria-label={`編集: ${title}`} title="編集" onClick={() => openItemDialog(item.id)}>
      <PencilSimpleIcon aria-hidden />
    </button>
  )
}

export function ProjectEditButton({ projectId, title }: { projectId: string; title: string }) {
  const { openProjectDialog } = useViewer()
  return (
    <button
      className={`edit-project quiet-action ${ICON_BUTTON}`}
      type="button"
      data-project-id={projectId}
      aria-label={`Projectを編集: ${title}`}
      title="Projectを編集"
      onClick={() => openProjectDialog(projectId)}
    >
      <PencilSimpleIcon aria-hidden />
    </button>
  )
}

// Completion is toggled from the status label on the left, never from a checkbox.
// The icon shows the state (Linear-style), next to its name in Japanese (docs/policies/ui-priority.md).
// A child task that is still open reads "↳ 子", so the row says where it sits as well as what it is.
function StateIcon({ item, child }: { item: Item; child: boolean }) {
  const props = { className: 'text-sm', 'aria-hidden': true } as const
  if (item.type === 'done') return item.status === 'closed' ? <XCircleIcon {...props} /> : <CheckCircleIcon {...props} weight="fill" />
  if (isOverdue(item)) return <WarningCircleIcon {...props} />
  if (item.status === 'doing') return <CircleHalfIcon {...props} />
  if (item.status === 'blocked') return <ProhibitIcon {...props} />
  if (item.status === 'waiting' || item.status === 'delegated') return <ClockIcon {...props} />
  if (item.status === 'verify') return <EyeIcon {...props} />
  return child ? <ArrowElbowDownRightIcon {...props} /> : <CircleIcon {...props} />
}

export function StatusControl({ item, label, child = false }: { item: Item; label: string; child?: boolean }) {
  const { pending, toggleCompletion } = useViewer()
  if (item.type === 'note')
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap px-1 text-xs font-bold text-muted">
        <NoteIcon className="text-sm" aria-hidden />
        {label}
      </span>
    )
  const done = item.type === 'done'
  const tone = isOverdue(item) ? 'text-red-700' : ['waiting', 'blocked', 'delegated'].includes(item.status) ? 'text-warn' : done ? 'text-done' : 'text-muted'
  const action = done ? '未完了に戻す' : '完了にする'
  const title = plainText(item.title)
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    const region = event.currentTarget.closest('#todayPanel, #projectRoot')?.id
    toggleCompletion(item.id, done, title, region ? `#${region}` : '')
  }
  return (
    <button
      className={`status-toggle inline-flex min-h-8 items-center gap-1 justify-self-start whitespace-nowrap rounded-md px-1 py-0.5 text-xs font-bold ${tone} transition-colors hover:bg-actionSoft hover:text-action focus-visible:outline-2 focus-visible:outline-action disabled:opacity-50`}
      type="button"
      data-item-id={item.id}
      data-done={String(done)}
      aria-label={`${action}: ${title}`}
      title={action}
      disabled={pending.has(item.id)}
      onClick={onClick}
    >
      <StateIcon item={item} child={child} />
      {label}
    </button>
  )
}

// Priority (only when not normal, as Linear hides "no priority") and labels, shown as words so color is
// never the only signal (docs/policies/ui-priority.md). Renders nothing when there is nothing to say.
export function ItemMeta({ item, className = '' }: { item: Item; className?: string }) {
  const priority = item.priority && item.priority !== 'normal' ? item.priority : null
  const tags = item.tags || []
  if (!priority && !tags.length && !item.start && !item.recurrence) return null
  return (
    <span className={`item-meta flex min-w-0 flex-wrap items-center gap-1 ${className}`}>
      {priority && (
        <span
          className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-bold ${priority === 'high' ? 'bg-warnSoft text-warn' : 'bg-doneSoft text-done'}`}
          data-priority={priority}
        >
          {priority === 'high' ? <ArrowUpIcon aria-hidden /> : <ArrowDownIcon aria-hidden />}
          優先度 {PRIORITY_LABELS[priority]}
        </span>
      )}
      {item.start && <span className="rounded-full bg-doneSoft px-1.5 py-0.5 text-xs text-done">開始 {formatDate(item.start)}</span>}
      {item.recurrence && (
        <span className="item-repeat inline-flex items-center gap-0.5 rounded-full bg-actionSoft px-1.5 py-0.5 text-xs text-action" title="繰り返し（完了すると次の回ができる）">
          <ArrowsClockwiseIcon aria-hidden />
          {recurrenceLabel(item.recurrence)}
        </span>
      )}
      {tags.map((tag) => (
        <span key={tag} className="item-tag rounded-full border border-line bg-white px-1.5 py-0.5 text-xs text-muted" data-tag={tag}>
          #{tag}
        </span>
      ))}
    </span>
  )
}

// Opens the detail panel (docs/spec/detail-panel.md); pressing it again on the open item closes it.
export function DetailButton({ item }: { item: Item }) {
  const { detailId, setDetailId } = useViewer()
  const open = detailId === item.id
  const title = plainText(item.title)
  return (
    <button
      className={`detail-item quiet-action ${ICON_BUTTON} ${open ? 'bg-actionSoft text-action' : ''}`}
      type="button"
      data-item-id={item.id}
      aria-label={`詳細: ${title}`}
      aria-expanded={open}
      aria-controls="detailPanel"
      title="詳細"
      onClick={() => setDetailId(open ? null : item.id)}
    >
      <SidebarSimpleIcon aria-hidden mirrored />
    </button>
  )
}
