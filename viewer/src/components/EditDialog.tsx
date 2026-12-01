import { TrashIcon } from '@phosphor-icons/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { fetchFullTasks } from '../api'
import {
  ACTION_KINDS,
  ACTION_STATUS_ORDER,
  FIELD_CLASS,
  PRIORITY_LABELS,
  PRIORITY_ORDER,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_ORDER,
  REFERENCE_STATUS_LABELS,
  REFERENCE_STATUS_ORDER,
  STATUS_LABELS,
} from '../lib/constants'
import { plainText } from '../lib/format'
import { useViewer } from '../model'
import { buildRecurrence, parseRecurrence, WEEKDAY_LABELS, WEEKDAYS, type RecurrenceForm, type RecurrenceKind } from '../lib/recurrence'
import { collectTags } from '../lib/tree'
import type { FoundNode, Operation, Project } from '../types'

// Spec: docs/spec/editing.md. Deletion has no confirmation dialog; it is undone with "元に戻す".

const LABEL = 'grid gap-1 text-xs font-bold text-muted'
const DELETE_BUTTON =
  'inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm font-bold text-warn transition-colors hover:bg-warnSoft disabled:cursor-not-allowed disabled:opacity-50'
const CANCEL_BUTTON = 'h-9 rounded-md px-3 text-sm font-bold text-muted transition-colors hover:text-action'
const SUBMIT_BUTTON = 'h-9 rounded-md bg-action px-3 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50'

const REPEAT_OPTIONS: { kind: RecurrenceKind; label: string }[] = [
  { kind: 'none', label: '繰り返さない' },
  { kind: 'daily', label: '毎日' },
  { kind: 'every', label: '◯日ごと' },
  { kind: 'weekly', label: '毎週（曜日を選ぶ）' },
  { kind: 'monthly', label: '毎月（日を選ぶ）' },
]

// Recurrence is built from selects only (docs/spec/editing.md); weekdays are toggle buttons, so they are
// never confused with the AI-selection checkbox.
function RecurrenceFields({ form, onChange }: { form: RecurrenceForm; onChange: (next: RecurrenceForm) => void }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-xs font-bold text-muted">繰り返し（完了すると次の回を作る）</legend>
      <div className="flex flex-wrap items-end gap-2">
        <select
          id="editRepeat"
          className={`${FIELD_CLASS} w-auto`}
          aria-label="繰り返し"
          value={form.kind}
          onChange={(event) => onChange({ ...form, kind: event.target.value as RecurrenceKind })}
        >
          {REPEAT_OPTIONS.map((option) => (
            <option key={option.kind} value={option.kind}>
              {option.label}
            </option>
          ))}
        </select>
        {form.kind === 'every' && (
          <label className="flex items-center gap-1 text-sm">
            <input
              id="editRepeatEvery"
              type="number"
              min={1}
              max={365}
              className={`${FIELD_CLASS} w-20`}
              value={form.every}
              onChange={(event) => onChange({ ...form, every: Number(event.target.value) })}
            />
            日ごと
          </label>
        )}
        {form.kind === 'monthly' && (
          <label className="flex items-center gap-1 text-sm">
            毎月
            <input
              id="editRepeatDay"
              type="number"
              min={1}
              max={31}
              className={`${FIELD_CLASS} w-16`}
              value={form.monthDay}
              onChange={(event) => onChange({ ...form, monthDay: Number(event.target.value) })}
            />
            日（その月に無い日は月末）
          </label>
        )}
      </div>
      {form.kind === 'weekly' && (
        <div id="editRepeatWeekdays" className="flex flex-wrap gap-1" role="group" aria-label="繰り返す曜日">
          {WEEKDAYS.map((day) => {
            const on = form.weekdays.includes(day)
            return (
              <button
                key={day}
                type="button"
                className={`h-8 w-8 rounded-full border text-sm font-bold transition-colors ${on ? 'border-action bg-action text-white' : 'border-line bg-white text-muted hover:text-action'}`}
                aria-pressed={on}
                aria-label={`${WEEKDAY_LABELS[day]}曜日`}
                onClick={() => onChange({ ...form, weekdays: on ? form.weekdays.filter((entry) => entry !== day) : [...form.weekdays, day] })}
              >
                {WEEKDAY_LABELS[day]}
              </button>
            )
          })}
        </div>
      )}
    </fieldset>
  )
}

function ItemForm({ found, close }: { found: FoundNode; close: (focusSelector?: string) => void }) {
  const { state, applyOperations, showStatus, setKeep } = useViewer()
  const knownTags = collectTags(state?.projects || [])
  const { project, item, parent, siblings, index } = found
  const isAction = ACTION_KINDS.has(item.kind)
  const statuses = isAction ? ACTION_STATUS_ORDER : REFERENCE_STATUS_ORDER
  const labels = isAction ? STATUS_LABELS : REFERENCE_STATUS_LABELS
  const hasChildren = (item.children || []).length > 0
  const [title, setTitle] = useState(item.title)
  const [status, setStatus] = useState(item.status)
  const [due, setDue] = useState(item.due || '')
  const [start, setStart] = useState(item.start || '')
  const [priority, setPriority] = useState(item.priority || 'normal')
  const [tagText, setTagText] = useState((item.tags || []).join(', '))
  const [repeat, setRepeat] = useState<RecurrenceForm>(() => parseRecurrence(item.recurrence, item.due))
  const [error, setError] = useState('')
  const titleRef = useRef<HTMLInputElement>(null)
  const editButton = `.edit-item[data-item-id="${CSS.escape(item.id)}"]`

  useEffect(() => titleRef.current?.focus(), [])

  async function save(event: FormEvent) {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed) {
      setError('タイトルを入力してください。')
      titleRef.current?.focus()
      return
    }
    const change: Operation = { op: 'update_item', id: item.id }
    const undo: Operation = { op: 'update_item', id: item.id }
    if (trimmed !== item.title) [change.title, undo.title] = [trimmed, item.title]
    if (status !== item.status) [change.status, undo.status] = [status, item.status]
    if (isAction && due !== (item.due || '')) [change.due, undo.due] = [due || null, item.due || null]
    if (isAction && start && due && start > due) {
      setError('開始日は期限より前の日にしてください。')
      return
    }
    if (isAction && start !== (item.start || '')) [change.start, undo.start] = [start || null, item.start || null]
    if (isAction && priority !== (item.priority || 'normal')) [change.priority, undo.priority] = [priority, item.priority || 'normal']
    // Labels are short free words, comma separated (as in Todoist or Trello); duplicates are dropped.
    const tags = [...new Set(tagText.split(/[,、]/).map((tag) => tag.trim()).filter(Boolean))]
    if (tags.join('\n') !== (item.tags || []).join('\n')) [change.tags, undo.tags] = [tags, item.tags || []]
    if (isAction) {
      const rule = buildRecurrence(repeat)
      if (repeat.kind === 'weekly' && !rule) {
        setError('毎週の繰り返しには曜日を1つ以上選んでください。')
        return
      }
      if ((rule || null) !== (item.recurrence || null)) [change.recurrence, undo.recurrence] = [rule, item.recurrence || null]
    }
    if (Object.keys(change).length === 2) {
      close(editButton)
      return
    }
    const ok = await applyOperations([change], setError)
    if (!ok) return
    close(editButton)
    // A recurring task saved as done creates its next occurrence; undo removes it again.
    const created = ok.created || []
    showStatus(`「${plainText(trimmed)}」を更新しました。${created.length ? '次の回を作りました。' : ''}`, 'ok', () =>
      applyOperations([undo, ...created.map((id) => ({ op: 'delete_item', id }))]).then((done) => done && showStatus('更新を元に戻しました。', 'ok')),
    )
  }

  async function remove() {
    // Read the full row first so undo can restore owner, tags, and the other fields the tree does not carry.
    const full = (await fetchFullTasks())?.items.find((entry) => entry.id === item.id)
    const restore: Operation = { op: 'add_item', project: project.id, id: item.id, title: item.title, kind: item.kind, status: item.status }
    if (parent) restore.parent = parent.id
    restore.position = index > 0 ? { after: siblings[index - 1].id } : 'first'
    if (full) {
      for (const field of ['due', 'start', 'priority', 'owner', 'assignee', 'recurrence', 'blockedBy', 'tags']) {
        if (full[field] !== null && full[field] !== undefined) restore[field] = full[field]
      }
    } else if (item.due) {
      restore.due = item.due
    }
    const ok = await applyOperations([{ op: 'delete_item', id: item.id }], setError)
    if (!ok) return
    setKeep((previous) => {
      const next = new Set(previous)
      next.delete(item.id)
      return next
    })
    close()
    const plain = plainText(item.title)
    showStatus(`「${plain}」を削除しました。`, 'ok', () =>
      applyOperations([restore]).then((done) => done && showStatus(`「${plain}」を元に戻しました。`, 'ok')),
    )
  }

  return (
    <form id="editForm" className="grid gap-3 p-4" method="dialog" onSubmit={save}>
      <h2 id="editDialogTitle" className="text-base font-bold">
        {isAction ? 'タスクを編集' : 'メモを編集'}
      </h2>
      <p className="truncate text-xs text-muted">
        {project.title}
        {parent ? ` > ${plainText(parent.title)}` : ''}
      </p>
      <label className={LABEL}>
        タイトル
        <input id="editTitle" ref={titleRef} className={FIELD_CLASS} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={500} required autoComplete="off" />
      </label>
      <div className={`grid gap-3 ${isAction ? 'sm:grid-cols-2' : ''}`}>
        <label className={LABEL}>
          状態
          <select id="editStatus" className={FIELD_CLASS} value={status} onChange={(event) => setStatus(event.target.value)}>
            {statuses.map((entry) => (
              <option key={entry} value={entry}>
                {labels[entry] || entry}
              </option>
            ))}
          </select>
        </label>
        {isAction && (
          <label className={LABEL}>
            優先度
            <select id="editPriority" className={FIELD_CLASS} value={priority} onChange={(event) => setPriority(event.target.value)}>
              {PRIORITY_ORDER.map((entry) => (
                <option key={entry} value={entry}>
                  {PRIORITY_LABELS[entry]}
                </option>
              ))}
            </select>
          </label>
        )}
        {isAction && (
          <label className={LABEL}>
            開始日（任意）
            <input id="editStart" type="date" className={FIELD_CLASS} value={start} max={due || undefined} onChange={(event) => setStart(event.target.value)} />
          </label>
        )}
        {isAction && (
          <label className={LABEL}>
            期限（空にすると期限なし）
            <input id="editDue" type="date" className={FIELD_CLASS} value={due} min={start || undefined} onChange={(event) => setDue(event.target.value)} />
          </label>
        )}
      </div>
      <label className={LABEL}>
        ラベル（任意。カンマ区切り）
        <input
          id="editTags"
          className={FIELD_CLASS}
          value={tagText}
          onChange={(event) => setTagText(event.target.value)}
          placeholder="例: 申請待ち, 現地"
          autoComplete="off"
          list="knownTags"
        />
      </label>
      <datalist id="knownTags">
        {knownTags.map((tag) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>
      {isAction && <RecurrenceFields form={repeat} onChange={setRepeat} />}
      <p id="editError" className="text-xs font-bold text-warn" role="alert">
        {error}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <button id="editDelete" className={DELETE_BUTTON} type="button" disabled={hasChildren} aria-describedby={hasChildren ? 'editDeleteNote' : undefined} onClick={remove}>
          <TrashIcon aria-hidden />
          削除
        </button>
        <div className="flex gap-2">
          <button id="editCancel" className={CANCEL_BUTTON} type="button" onClick={() => close(editButton)}>
            キャンセル
          </button>
          <button className={SUBMIT_BUTTON} type="submit">
            保存
          </button>
        </div>
      </div>
      {hasChildren && (
        <p id="editDeleteNote" className="-mt-1 text-xs text-muted">
          子があるため削除できません。先に子を移動か削除してください。
        </p>
      )}
    </form>
  )
}

const NEW_WORKSPACE = '__new__'

function ProjectForm({ project, close }: { project: Project | null; close: (focusSelector?: string) => void }) {
  const { state, applyOperations, showStatus } = useViewer()
  const workspaces = [...new Set((state?.projects || []).map((entry) => entry.workspace))]
  const hasItems = Boolean(project && project.items.length)
  const [title, setTitle] = useState(project?.title || '')
  const [workspace, setWorkspace] = useState(project?.workspace || workspaces[0] || NEW_WORKSPACE)
  const [newWorkspace, setNewWorkspace] = useState('')
  const [status, setStatus] = useState(project?.status || 'active')
  const [period, setPeriod] = useState(project?.period || '')
  const [error, setError] = useState('')
  const titleRef = useRef<HTMLInputElement>(null)
  const newWorkspaceRef = useRef<HTMLInputElement>(null)

  useEffect(() => titleRef.current?.focus(), [])

  async function save(event: FormEvent) {
    event.preventDefault()
    const trimmedTitle = title.trim()
    const trimmedPeriod = period.trim()
    if (!trimmedTitle) {
      setError('タイトルを入力してください。')
      return
    }
    const operations: Operation[] = []
    let target = workspace
    if (workspace === NEW_WORKSPACE) {
      target = newWorkspace.trim()
      if (!/^[a-z0-9][a-z0-9-]*$/.test(target)) {
        setError('新しいWorkspaceのIDは、英小文字・数字・ハイフンで入力してください（例: work）。')
        newWorkspaceRef.current?.focus()
        return
      }
      if (!workspaces.includes(target)) operations.push({ op: 'add_workspace', id: target, label: target })
    }

    if (!project) {
      operations.push({ op: 'add_project', workspace: target, title: trimmedTitle, ...(trimmedPeriod ? { period: trimmedPeriod } : {}) })
      const result = await applyOperations(operations, setError)
      if (!result) return
      const newId = result.created?.find((id) => id !== target)
      close(newId ? `.context-select[data-project-id="${CSS.escape(newId)}"][data-item-id=""]` : undefined)
      showStatus(
        `Project「${trimmedTitle}」を追加しました。`,
        'ok',
        newId
          ? () =>
              applyOperations([{ op: 'delete_project', id: newId }]).then(
                (done) => done && showStatus(`Project「${trimmedTitle}」の追加を取り消しました。`, 'ok'),
              )
          : undefined,
      )
      return
    }

    const change: Operation = { op: 'update_project', id: project.id }
    const undo: Operation = { op: 'update_project', id: project.id }
    if (trimmedTitle !== project.title) [change.title, undo.title] = [trimmedTitle, project.title]
    if (status !== project.status) [change.status, undo.status] = [status, project.status]
    if (trimmedPeriod !== (project.period || '')) [change.period, undo.period] = [trimmedPeriod || null, project.period || null]
    if (target !== project.workspace) [change.workspace, undo.workspace] = [target, project.workspace]
    if (Object.keys(change).length === 2 && !operations.length) {
      close()
      return
    }
    const result = await applyOperations([...operations, change], setError)
    if (!result) return
    close()
    showStatus(`Project「${trimmedTitle}」を更新しました。`, 'ok', () =>
      applyOperations([undo]).then((done) => done && showStatus('更新を元に戻しました。', 'ok')),
    )
  }

  async function remove() {
    if (!project) return
    const full = (await fetchFullTasks())?.projects.find((entry) => entry.id === project.id)
    const restore: Operation = { op: 'add_project', id: project.id, workspace: project.workspace, title: project.title, status: project.status }
    if (full) {
      for (const field of ['owner', 'keywords', 'links', 'period']) {
        if (full[field] !== null && full[field] !== undefined) restore[field] = full[field]
      }
    }
    const result = await applyOperations([{ op: 'delete_project', id: project.id }], setError)
    if (!result) return
    close()
    showStatus(`Project「${project.title}」を削除しました。`, 'ok', () =>
      applyOperations([restore]).then((done) => done && showStatus(`Project「${project.title}」を元に戻しました。`, 'ok')),
    )
  }

  return (
    <form id="projectForm" className="grid gap-3 p-4" method="dialog" onSubmit={save}>
      <h2 id="editDialogTitle" className="text-base font-bold">
        {project ? 'Projectを編集' : 'Projectを追加'}
      </h2>
      <label className={LABEL}>
        タイトル
        <input id="projectTitle" ref={titleRef} className={FIELD_CLASS} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} required autoComplete="off" />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={LABEL}>
          Workspace
          <select id="projectWorkspace" className={FIELD_CLASS} value={workspace} onChange={(event) => setWorkspace(event.target.value)}>
            {workspaces.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
            <option value={NEW_WORKSPACE}>新しいWorkspace…</option>
          </select>
        </label>
        <label id="newWorkspaceField" className={LABEL} hidden={workspace !== NEW_WORKSPACE}>
          新しいWorkspaceのID（英小文字・数字・ハイフン）
          <input
            id="projectNewWorkspace"
            ref={newWorkspaceRef}
            className={FIELD_CLASS}
            placeholder="work"
            autoComplete="off"
            pattern="[a-z0-9][a-z0-9-]*"
            value={newWorkspace}
            onChange={(event) => setNewWorkspace(event.target.value)}
          />
        </label>
        {project && (
          <label className={LABEL}>
            状態
            <select id="projectStatus" className={FIELD_CLASS} value={status} onChange={(event) => setStatus(event.target.value)}>
              {PROJECT_STATUS_ORDER.map((entry) => (
                <option key={entry} value={entry}>
                  {PROJECT_STATUS_LABELS[entry]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={LABEL}>
          期（任意。例: 2026h2）
          <input id="projectPeriod" className={FIELD_CLASS} value={period} onChange={(event) => setPeriod(event.target.value)} autoComplete="off" />
        </label>
      </div>
      <p id="editError" className="text-xs font-bold text-warn" role="alert">
        {error}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        {project ? (
          <button
            id="projectDelete"
            className={DELETE_BUTTON}
            type="button"
            disabled={hasItems}
            aria-describedby={hasItems ? 'projectDeleteNote' : undefined}
            onClick={remove}
          >
            <TrashIcon aria-hidden />
            削除
          </button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button id="editCancel" className={CANCEL_BUTTON} type="button" onClick={() => close()}>
            キャンセル
          </button>
          <button className={SUBMIT_BUTTON} type="submit">
            {project ? '保存' : '追加'}
          </button>
        </div>
      </div>
      {hasItems && (
        <p id="projectDeleteNote" className="-mt-1 text-xs text-muted">
          タスクやメモがあるため削除できません。終わったProjectは状態を「クローズ」にします。
        </p>
      )}
    </form>
  )
}

// One <dialog> for editing items and projects. While it is open, auto-refresh waits.
export function EditDialog() {
  const { dialog, closeDialog } = useViewer()
  const ref = useRef<HTMLDialogElement>(null)
  // The selector to focus after closing; Escape closes without one and falls back to the opener.
  const focusAfter = useRef<string | undefined>(undefined)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (dialog && !element.open) element.showModal()
    if (!dialog && element.open) element.close()
  }, [dialog])

  const close = (focusSelector?: string) => {
    focusAfter.current = focusSelector
    ref.current?.close()
  }

  const key = dialog ? (dialog.kind === 'item' ? `item:${dialog.found.item.id}` : `project:${dialog.project?.id || 'new'}`) : 'none'

  return (
    <dialog
      id="editDialog"
      ref={ref}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-md border border-line p-0 text-ink shadow-panel backdrop:bg-black/30"
      aria-labelledby="editDialogTitle"
      onClose={() => {
        const selector = focusAfter.current
        focusAfter.current = undefined
        if (dialog) closeDialog(selector)
      }}
    >
      {dialog?.kind === 'item' && <ItemForm key={key} found={dialog.found} close={close} />}
      {dialog?.kind === 'project' && <ProjectForm key={key} project={dialog.project} close={close} />}
    </dialog>
  )
}
