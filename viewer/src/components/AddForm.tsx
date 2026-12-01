import { useEffect, useRef, useState, type FormEvent } from 'react'
import { plainText } from '../lib/format'
import { useViewer } from '../model'
import type { AddTarget, Operation } from '../types'

// "Add to the selected context": the target comes from the server (state.addTarget),
// the same rule the CLI uses for --in-context (docs/spec/current-context.md).

function addTargetLabel(target: AddTarget): string {
  return target.parentId ? `${target.projectTitle} > ${plainText(target.parentTitle)}` : `${target.projectTitle}（Project直下）`
}

const FIELD = 'h-9 border-b border-field bg-white px-1 text-sm font-normal text-ink outline-none transition-colors focus:border-action'

function AddFormBody({ target, close }: { target: AddTarget; close: () => void }) {
  const { post, loadState, showStatus, applyOperations, setKeep, focus } = useViewer()
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('task')
  const [due, setDue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)

  useEffect(() => titleRef.current?.focus(), [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    const trimmed = title.trim()
    if (!trimmed) {
      setError('タイトルを入力してください。')
      titleRef.current?.focus()
      return
    }
    const operation: Operation = { op: 'add_item', project: target.projectId, title: trimmed, kind }
    if (target.parentId) operation.parent = target.parentId
    if (kind === 'task' && due) operation.due = due

    setBusy(true)
    const response = await post([operation]).catch(() => null)
    if (!response) {
      setError('サーバーに接続できませんでした。')
      setBusy(false)
      return
    }
    if (response.status === 412) {
      await loadState()
      setError('ほかの場所で更新されていたため、最新の内容を読み込みました。追加先を確かめて、もう一度「追加」を押してください。')
      setBusy(false)
      return
    }
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      setError(`追加できませんでした: ${body.message || response.status}`)
      setBusy(false)
      return
    }
    const createdId: string | undefined = body.created?.[0]
    if (createdId) setKeep((previous) => new Set(previous).add(createdId))
    setTitle('')
    setDue('')
    setBusy(false)
    const where = addTargetLabel(target)
    await loadState()
    const undo = createdId
      ? async () => {
          const result = await applyOperations([{ op: 'delete_item', id: createdId }], () =>
            showStatus(`「${trimmed}」の追加を取り消せませんでした。画面を確かめて、もう一度操作してください。`, 'warn'),
          )
          if (result) showStatus(`「${trimmed}」の追加を取り消しました。`, 'ok')
        }
      : undefined
    showStatus(`「${trimmed}」を ${where} に追加しました。`, 'ok', undo)
    focus('#addTitle')
  }

  return (
    <form
      id="addItemForm"
      className="grid gap-2 border-b border-line py-3"
      aria-label="選択中の場所に追加"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close()
      }}
    >
      <p className="text-xs text-muted">
        追加先: <span className="font-bold text-ink">{addTargetLabel(target)}</span>
      </p>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_10rem_auto] sm:items-end">
        <label className="grid gap-1 text-xs font-bold text-muted">
          タイトル
          <input
            id="addTitle"
            ref={titleRef}
            name="title"
            className={FIELD}
            autoComplete="off"
            maxLength={500}
            required
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-xs font-bold text-muted">
          種類
          <select id="addKind" name="kind" className={FIELD} value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="task">タスク</option>
            <option value="note">メモ</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs font-bold text-muted">
          期限（任意）
          <input
            id="addDue"
            name="due"
            type="date"
            className={`${FIELD} disabled:opacity-50`}
            disabled={kind !== 'task'}
            value={due}
            onChange={(event) => setDue(event.target.value)}
          />
        </label>
        <div className="flex gap-2">
          <button
            id="addSubmit"
            className="h-9 rounded-md bg-action px-3 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            type="submit"
            disabled={busy}
          >
            追加
          </button>
          <button id="closeAddForm" className="h-9 rounded-md px-2 text-sm font-bold text-muted transition-colors hover:text-action" type="button" onClick={close}>
            閉じる
          </button>
        </div>
      </div>
      <p id="addError" className="text-xs font-bold text-warn" role="alert">
        {error}
      </p>
    </form>
  )
}

export function AddForm() {
  const { state, addFormOpen, setAddFormOpen, focus } = useViewer()
  const target = state?.addTarget
  const open = addFormOpen && Boolean(target?.ok)
  const close = () => {
    setAddFormOpen(false)
    focus('#openAddForm')
  }
  return (
    <section id="addForm" hidden={!open} aria-label="選択中の場所に追加">
      {/* Keyed by target: what the user is typing survives reloads, but not a change of target. */}
      {open && target && <AddFormBody key={`${target.projectId}/${target.parentId || ''}`} target={target} close={close} />}
    </section>
  )
}
