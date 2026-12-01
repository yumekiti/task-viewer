import { ArrowDownIcon, ArrowUpIcon, XIcon } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { fetchItemHistory, type HistoryEntry } from '../api'
import { PRIORITY_LABELS, STATUS_LABELS } from '../lib/constants'
import { duePillClass, dueText, plainText, statusLabel } from '../lib/format'
import { findNode } from '../lib/tree'
import { useViewer } from '../model'
import type { Item, Operation, Project } from '../types'
import { EditButton, InlineMarkdown, ItemMeta, SelectBox, StatusControl } from './controls'

// Spec: docs/spec/detail-panel.md. Like Linear's Peek: a panel over the right side that shows one task
// without leaving the tree or the board, and follows the parent or a child when one is clicked.

const FIELD_NAMES: Record<string, string> = {
  title: 'タイトル',
  status: '状態',
  due: '期限',
  start: '開始日',
  priority: '優先度',
  tags: 'ラベル',
  assignee: '担当',
  parent: '親',
  kind: '種類',
  recurrence: '繰り返し',
}
const SOURCE_NAMES: Record<string, string> = { web: '画面', cli: 'AI / CLI', import: '取り込み' }

function describe(op: Operation, itemId: string): string {
  const fields = Object.keys(op).filter((key) => key in FIELD_NAMES && key !== 'parent')
  // The history of an Item also lists changes to its children (the parent field points here).
  if (op.id !== itemId) {
    const name = typeof op.title === 'string' ? `「${plainText(op.title)}」` : ''
    if (op.op === 'add_item') return `子${name}を追加`
    return `子${name || ` ${String(op.id)} `}を変更`
  }
  switch (op.op) {
    case 'add_item':
      return '作成'
    case 'complete_item':
      return '完了にした'
    case 'reopen_item':
      return '未完了に戻した'
    case 'delete_item':
      return '削除'
    case 'move_item':
      return '移動'
    case 'update_item': {
      if (typeof op.status === 'string' && fields.length === 1) return `状態を「${STATUS_LABELS[op.status] || op.status}」に`
      if (typeof op.priority === 'string' && fields.length === 1) return `優先度を「${PRIORITY_LABELS[op.priority] || op.priority}」に`
      return fields.length ? `${fields.map((key) => FIELD_NAMES[key]).join('・')}を変更` : '変更'
    }
    default:
      return op.op
  }
}

function pathOf(project: Project, itemId: string): Item[] {
  const trail: Item[] = []
  const walk = (items: Item[]): boolean =>
    items.some((entry) => {
      trail.push(entry)
      if (entry.id === itemId || walk(entry.children || [])) return true
      trail.pop()
      return false
    })
  walk(project.items)
  return trail.slice(0, -1)
}

function History({ item }: { item: Item }) {
  const { state } = useViewer()
  const [entries, setEntries] = useState<HistoryEntry[] | null | undefined>(undefined)
  const revision = state?.revision
  useEffect(() => {
    let live = true
    fetchItemHistory(item.id).then((result) => live && setEntries(result))
    return () => {
      live = false
    }
  }, [item.id, revision])
  if (entries === undefined) return <p className="text-xs text-muted">読み込み中…</p>
  if (entries === null) return <p className="text-xs text-warn">変更履歴を読み込めませんでした。</p>
  if (!entries.length) return <p className="text-xs text-muted">この画面やCLIで変えた記録はまだありません（取り込みで作られたまま）。</p>
  return (
    <ol className="grid gap-1.5">
      {entries.map((entry) => (
        <li key={entry.revision} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs">
          <time className="text-muted" dateTime={entry.changedAt}>
            {entry.changedAt.slice(0, 16).replace('T', ' ')}
          </time>
          <span>
            <span className="font-bold">{SOURCE_NAMES[entry.source] || entry.source}</span>: {entry.operations.map((op) => describe(op, item.id)).join('、')}
          </span>
        </li>
      ))}
    </ol>
  )
}

function ItemLink({ item, label }: { item: Item; label?: string }) {
  const { setDetailId } = useViewer()
  return (
    <button className="detail-link min-w-0 text-left text-sm font-bold text-action underline-offset-2 [overflow-wrap:anywhere] hover:underline" type="button" onClick={() => setDetailId(item.id)}>
      {label || plainText(item.title)}
    </button>
  )
}

export function DetailPanel() {
  const { state, detailId, setDetailId } = useViewer()
  const closeRef = useRef<HTMLButtonElement>(null)
  const found = state && detailId ? findNode(state.projects, detailId) : null

  useEffect(() => {
    if (!detailId) return
    closeRef.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        const opener = document.querySelector<HTMLElement>(`.detail-item[data-item-id="${CSS.escape(detailId)}"]`)
        setDetailId(null)
        opener?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [detailId, setDetailId])

  if (!detailId) return null
  const close = () => setDetailId(null)

  return (
    <aside
      id="detailPanel"
      className="fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-line bg-panel shadow-panel sm:w-[26rem]"
      aria-labelledby="detailTitle"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h2 className="text-xs font-bold text-muted">詳細</h2>
        <button ref={closeRef} id="closeDetail" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-actionSoft hover:text-action" type="button" aria-label="詳細を閉じる" title="閉じる（Esc）" onClick={close}>
          <XIcon aria-hidden />
        </button>
      </div>
      {!found ? (
        <p className="p-4 text-sm text-muted">このタスクは見つかりません（削除されたか、AI / CLI で移動された可能性があります）。</p>
      ) : (
        <DetailBody project={found.project} item={found.item} />
      )}
    </aside>
  )
}

function DetailBody({ project, item }: { project: Project; item: Item }) {
  const { moveSibling } = useViewer()
  const path = pathOf(project, item.id)
  const children = item.children || []
  const tasks = children.filter((child) => child.type !== 'note')
  const notes = children.filter((child) => child.type === 'note')
  return (
    <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4">
      <div className="grid gap-1">
        <p className="text-xs text-muted [overflow-wrap:anywhere]">
          {project.workspace} / {project.title}
        </p>
        {path.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted">
            {path.map((entry, index) => (
              <span key={entry.id} className="inline-flex items-center gap-1">
                {index > 0 && <span aria-hidden>&gt;</span>}
                <ItemLink item={entry} />
              </span>
            ))}
          </p>
        )}
        <h3 id="detailTitle" className="text-base leading-snug font-bold [overflow-wrap:anywhere]">
          <InlineMarkdown text={item.title} />
        </h3>
        <ItemMeta item={item} className="mt-1" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <StatusControl item={item} label={statusLabel(item)} />
        {item.due && <span className={duePillClass(item)}>{dueText(item)}</span>}
        <span className="ml-auto inline-flex items-center gap-1">
          <button className="detail-move inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-actionSoft hover:text-action" type="button" aria-label={`上へ移動: ${plainText(item.title)}`} title="上へ（Alt + ↑）" onClick={() => moveSibling(item.id, -1)}>
            <ArrowUpIcon aria-hidden />
          </button>
          <button className="detail-move inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-actionSoft hover:text-action" type="button" aria-label={`下へ移動: ${plainText(item.title)}`} title="下へ（Alt + ↓）" onClick={() => moveSibling(item.id, 1)}>
            <ArrowDownIcon aria-hidden />
          </button>
          <EditButton item={item} />
          <SelectBox projectId={project.id} itemId={item.id} label={item.title} />
        </span>
      </div>

      {tasks.length > 0 && (
        <section aria-labelledby="detailChildren">
          <h4 id="detailChildren" className="mb-1 text-xs font-bold text-muted">
            子のタスク（完了 {tasks.filter((child) => child.type === 'done').length}/{tasks.length}）
          </h4>
          <ul className="grid gap-1">
            {tasks.map((child) => (
              <li key={child.id} className="flex min-w-0 items-baseline gap-2">
                <span className={`shrink-0 text-xs font-bold ${child.type === 'done' ? 'text-done' : 'text-muted'}`}>{statusLabel(child, 'open')}</span>
                <ItemLink item={child} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {notes.length > 0 && (
        <section aria-labelledby="detailNotes">
          <h4 id="detailNotes" className="mb-1 text-xs font-bold text-muted">
            メモ・リンク
          </h4>
          <ul className="grid gap-1 text-sm">
            {notes.map((note) => (
              <li key={note.id} className="[overflow-wrap:anywhere]">
                <InlineMarkdown text={note.title} />
                {Boolean(note.children?.length) && (
                  <>
                    {' '}
                    <ItemLink item={note} label={`（下に${note.children!.length}件）`} />
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="detailHistory">
        <h4 id="detailHistory" className="mb-1 text-xs font-bold text-muted">
          変更履歴
        </h4>
        <History item={item} />
      </section>
    </div>
  )
}
