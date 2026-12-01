import { PlusIcon } from '@phosphor-icons/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { STATUS_LABELS } from '../lib/constants'
import { useViewer } from '../model'
import type { Operation } from '../types'

// Add in place (docs/spec/editing.md "その場で追加"): from a board column (Trello's "Add a card", Linear's
// column "+") or a Project heading in the tree. The target is always shown and chosen explicitly;
// the title is never parsed to guess one (AGENTS.md).

const LAST_PROJECT_KEY = 'task-viewer.lastAddProject.v1'
const FIELD = 'h-8 w-full border-b border-field bg-white px-1 text-sm text-ink outline-none transition-colors focus:border-action'

function rememberProject(projectId: string) {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, projectId)
  } catch {
    // Storage may be unavailable; the default just falls back to the first project.
  }
}

function lastProject(): string {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY) || ''
  } catch {
    return ''
  }
}

interface Props {
  // Fixed target project (tree heading). Without it the form offers a project select (board column).
  projectId?: string
  // Status for the new task (board column); notes are only offered when this is not set.
  status?: string
  label: string
  close: () => void
}

export function InlineAddForm({ projectId, status, label, close }: Props) {
  const { state, filters, applyOperations, showStatus, setKeep } = useViewer()
  const projects = (state?.projects || []).filter((project) => project.status !== 'closed' || project.id === projectId)
  const choices = projects.filter((project) => filters.workspace === 'all' || project.workspace === filters.workspace)
  const initialProject =
    projectId ||
    (filters.projectFilter !== 'all' ? filters.projectFilter : '') ||
    (choices.some((project) => project.id === lastProject()) ? lastProject() : '') ||
    choices[0]?.id ||
    ''
  const [target, setTarget] = useState(initialProject)
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('task')
  const [due, setDue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)

  useEffect(() => titleRef.current?.focus(), [])

  const targetProject = projects.find((project) => project.id === target)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed) {
      setError('タイトルを入力してください。')
      titleRef.current?.focus()
      return
    }
    if (!targetProject) {
      setError('追加先の Project を選んでください。')
      return
    }
    const operation: Operation = { op: 'add_item', project: targetProject.id, title: trimmed, kind }
    if (kind === 'task' && status) operation.status = status
    if (kind === 'task' && due) operation.due = due
    setBusy(true)
    const result = await applyOperations([operation], setError)
    setBusy(false)
    if (!result) return
    rememberProject(targetProject.id)
    const createdId = result.created?.[0]
    if (createdId) setKeep((previous) => new Set(previous).add(createdId))
    setTitle('')
    setDue('')
    setError('')
    titleRef.current?.focus()
    const where = status ? `${targetProject.title}（${STATUS_LABELS[status] || status}）` : targetProject.title
    showStatus(
      `「${trimmed}」を ${where} に追加しました。`,
      'ok',
      createdId
        ? () => applyOperations([{ op: 'delete_item', id: createdId }]).then((done) => done && showStatus(`「${trimmed}」の追加を取り消しました。`, 'ok'))
        : undefined,
    )
  }

  return (
    <form
      className="inline-add grid gap-2 rounded-md border border-line bg-white p-2"
      aria-label={label}
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          close()
        }
      }}
    >
      {projectId ? (
        <p className="text-xs text-muted">
          追加先: <span className="font-bold text-ink">{targetProject?.title}（Project直下）</span>
        </p>
      ) : (
        <label className="grid gap-0.5 text-xs font-bold text-muted">
          追加先の Project
          <select className={`inline-add-project ${FIELD}`} value={target} onChange={(event) => setTarget(event.target.value)} required>
            {choices.map((project) => (
              <option key={project.id} value={project.id}>
                {filters.workspace === 'all' ? `${project.workspace} / ${project.title}` : project.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="grid gap-0.5 text-xs font-bold text-muted">
        タイトル
        <input
          ref={titleRef}
          className={`inline-add-title ${FIELD}`}
          value={title}
          maxLength={500}
          autoComplete="off"
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        {!status && (
          <label className="grid gap-0.5 text-xs font-bold text-muted">
            種類
            <select className={`${FIELD} w-24`} value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="task">タスク</option>
              <option value="note">メモ</option>
            </select>
          </label>
        )}
        <label className="grid gap-0.5 text-xs font-bold text-muted">
          期限（任意）
          <input className={`${FIELD} w-36 disabled:opacity-50`} type="date" disabled={kind !== 'task'} value={due} onChange={(event) => setDue(event.target.value)} />
        </label>
        <span className="ml-auto flex gap-1">
          <button className="h-8 rounded-md bg-action px-3 text-sm font-bold text-white disabled:opacity-50" type="submit" disabled={busy}>
            追加
          </button>
          <button className="h-8 rounded-md px-2 text-sm font-bold text-muted transition-colors hover:text-action" type="button" onClick={close}>
            閉じる
          </button>
        </span>
      </div>
      {error && (
        <p className="text-xs font-bold text-warn" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}

export function AddHereButton({ label, onClick, compact = false }: { label: string; onClick: () => void; compact?: boolean }) {
  return compact ? (
    <button
      className="inline-add-open quiet-action inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-actionSoft hover:text-action"
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <PlusIcon aria-hidden />
    </button>
  ) : (
    <button
      className="inline-add-open inline-flex items-center gap-1 rounded-md px-2 py-1 text-left text-xs font-bold text-muted transition-colors hover:bg-white hover:text-action"
      type="button"
      onClick={onClick}
    >
      <PlusIcon aria-hidden />
      {label}
    </button>
  )
}
