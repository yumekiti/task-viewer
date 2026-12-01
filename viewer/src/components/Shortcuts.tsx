import { CommandIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { plainText } from '../lib/format'
import { readSavedViews, type Filters } from '../lib/filters'
import { applyTheme, THEME_LABELS, THEME_ORDER } from '../lib/theme'
import { findNode } from '../lib/tree'
import { useViewer } from '../model'

// Spec: docs/spec/shortcuts.md. Single-key shortcuts and a Ctrl/Cmd+K command menu, as in Linear and
// GitHub. The menu only filters its own command names by the typed text; it never interprets text as
// a task or routes anything (AGENTS.md: no natural-language panels).

const SHORTCUTS: { keys: string; label: string }[] = [
  { keys: 'Ctrl / ⌘ + K', label: 'コマンドメニュー' },
  { keys: '?', label: 'ショートカットの一覧' },
  { keys: '/', label: '検索欄へ' },
  { keys: 'j / k', label: '次 / 前のタスクへ（詳細を開いていれば詳細も移る）' },
  { keys: 'Space', label: '選んでいるタスクの詳細を開く / 閉じる' },
  { keys: 'e', label: '選んでいるタスクを編集' },
  { keys: 'x', label: '選んでいるタスクを完了 / 未完了に戻す' },
  { keys: 's', label: '選んでいるタスクを「AIに伝える」に入れる / 外す' },
  { keys: 'Alt + ↑ / ↓', label: '選んでいるタスクを兄弟の中で上 / 下へ動かす' },
  { keys: 't / b / c', label: 'Tasks / 看板 / カレンダーのタブへ' },
  { keys: '[ / ]', label: 'Project一覧 / 近いものの列を畳む・開く' },
  { keys: 'Esc', label: '詳細・メニューを閉じる' },
]

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  if (!element) return false
  return element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName)
}

// The rows of the visible tab, in reading order: tree rows on Tasks, cards on the board.
function rowButtons(): HTMLElement[] {
  const root = document.querySelector<HTMLElement>('#projectRoot:not([hidden]), #boardRoot:not([hidden]), #calendarRoot:not([hidden]), #tableRoot:not([hidden])')
  // Only visible ones: the calendar keeps a hidden month grid or list depending on the screen width.
  return root ? [...root.querySelectorAll<HTMLElement>('.detail-item')].filter((button) => button.offsetParent !== null) : []
}

function activeItemId(): string | null {
  const element = document.activeElement as HTMLElement | null
  return element?.closest<HTMLElement>('[data-item-id]')?.dataset.itemId || null
}

interface Command {
  id: string
  group: string
  label: string
  run: () => void
}

function CommandMenu({ open, initialHelp, onClose }: { open: boolean; initialHelp: boolean; onClose: () => void }) {
  const model = useViewer()
  const { state, setView, changeFilters, clearFilters, openProjectDialog, setAddFormOpen, focus, toggleSide } = model
  const ref = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [help, setHelp] = useState(initialHelp)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      setQuery('')
      setIndex(0)
      setHelp(initialHelp)
      inputRef.current?.focus()
    }
    if (!open && dialog.open) dialog.close()
  }, [open, initialHelp])

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [
      { id: 'tab-tasks', group: '表示', label: 'Tasks のタブへ', run: () => setView('tasks') },
      { id: 'tab-board', group: '表示', label: '看板のタブへ', run: () => setView('board') },
      { id: 'tab-calendar', group: '表示', label: 'カレンダーのタブへ', run: () => setView('calendar') },
      { id: 'tab-table', group: '表示', label: '表のタブへ', run: () => setView('table') },
      { id: 'search', group: '表示', label: '検索欄へ', run: () => focus('#searchInput') },
      { id: 'toggle-nav', group: '表示', label: 'Project一覧の列を畳む / 開く', run: () => toggleSide('nav') },
      { id: 'toggle-nearby', group: '表示', label: '近いものの列を畳む / 開く', run: () => toggleSide('nearby') },
      { id: 'all', group: 'Project', label: 'すべての Project を表示', run: () => changeFilters({ workspace: 'all', projectFilter: 'all' }) },
    ]
    for (const project of state?.projects || []) {
      list.push({
        id: `project-${project.id}`,
        group: 'Project',
        label: `${project.workspace} / ${project.title}`,
        run: () => changeFilters({ workspace: project.workspace, projectFilter: project.id }),
      })
    }
    const filter = (id: string, label: string, patch: Partial<Filters>) => list.push({ id, group: '絞り込み', label, run: () => changeFilters(patch) })
    filter('due-overdue', '期限切れだけ', { due: 'overdue', filter: 'open' })
    filter('due-today', '今日までのもの', { due: 'today', filter: 'open' })
    filter('due-week', '7日以内のもの', { due: 'week', filter: 'open' })
    filter('priority-high', '優先度 高だけ', { priority: 'high' })
    list.push({ id: 'clear', group: '絞り込み', label: '絞り込みをすべて解除', run: () => clearFilters() })
    for (const view of readSavedViews()) filter(`view-${view.name}`, `保存した条件: ${view.name}`, view.filters)
    list.push({ id: 'add-project', group: '追加', label: 'Project を追加', run: () => openProjectDialog(null) })
    if (state?.addTarget?.ok) list.push({ id: 'add-here', group: '追加', label: '選択中の場所に追加（ここに追加）', run: () => setAddFormOpen(true) })
    for (const theme of THEME_ORDER)
      list.push({
        id: `theme-${theme}`,
        group: '表示',
        label: `色: ${THEME_LABELS[theme]}`,
        run: () => {
          applyTheme(theme)
          window.dispatchEvent(new CustomEvent('task-viewer-theme', { detail: theme }))
        },
      })
    list.push({ id: 'help', group: 'ヘルプ', label: 'ショートカットの一覧', run: () => setHelp(true) })
    return list
  }, [state, setView, changeFilters, clearFilters, openProjectDialog, setAddFormOpen, focus, toggleSide])

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = commands.filter((command) => words.every((word) => `${command.group} ${command.label}`.toLowerCase().includes(word)))
  const current = Math.min(index, Math.max(matches.length - 1, 0))

  const run = (command: Command) => {
    if (command.id !== 'help') onClose()
    command.run()
  }

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setIndex((current + 1) % Math.max(matches.length, 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setIndex((current - 1 + matches.length) % Math.max(matches.length, 1))
    } else if (event.key === 'Enter' && matches[current]) {
      event.preventDefault()
      run(matches[current])
    }
  }

  return (
    <dialog
      id="commandMenu"
      ref={ref}
      className="m-auto mt-[12vh] w-[min(34rem,calc(100vw-2rem))] rounded-md border border-line p-0 text-ink shadow-panel backdrop:bg-black/30"
      aria-label={help ? 'ショートカットの一覧' : 'コマンドメニュー'}
      onClose={onClose}
    >
      {help ? (
        <div className="grid gap-3 p-4">
          <h2 className="text-base font-bold">ショートカットの一覧</h2>
          <p className="text-xs text-muted">入力欄で文字を打っている間は効きません。「選んでいるタスク」は、j / k や Tab でフォーカスしている行・カードです。</p>
          <dl id="shortcutList" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            {SHORTCUTS.map((entry) => (
              <div key={entry.keys} className="contents">
                <dt>
                  <kbd className="rounded border border-line bg-paper px-1.5 py-0.5 text-xs font-bold">{entry.keys}</kbd>
                </dt>
                <dd>{entry.label}</dd>
              </div>
            ))}
          </dl>
          <div className="flex justify-end">
            <button className="h-9 rounded-md px-3 text-sm font-bold text-muted transition-colors hover:text-action" type="button" onClick={onClose}>
              閉じる
            </button>
          </div>
        </div>
      ) : (
        <div className="grid">
          <label className="relative block border-b border-line">
            <MagnifyingGlassIcon className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" aria-hidden />
            <input
              id="commandInput"
              ref={inputRef}
              className="h-12 w-full bg-white pr-3 pl-9 text-sm outline-none"
              placeholder="コマンドを絞り込む（例: 看板、期限、Project名）"
              aria-label="コマンドを絞り込む"
              aria-controls="commandList"
              aria-activedescendant={matches[current] ? `command-${matches[current].id}` : undefined}
              autoComplete="off"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setIndex(0)
              }}
              onKeyDown={onKeyDown}
            />
          </label>
          <ul id="commandList" className="max-h-[50vh] overflow-y-auto p-1" role="listbox" aria-label="コマンド">
            {matches.length ? (
              matches.map((command, position) => (
                <li
                  key={command.id}
                  id={`command-${command.id}`}
                  role="option"
                  aria-selected={position === current}
                  className={`flex cursor-pointer items-baseline gap-2 rounded-md px-3 py-2 text-sm ${position === current ? 'bg-actionSoft text-action' : 'hover:bg-paper'}`}
                  onMouseEnter={() => setIndex(position)}
                  onClick={() => run(command)}
                >
                  <span className="w-16 shrink-0 text-xs text-muted">{command.group}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{command.label}</span>
                </li>
              ))
            ) : (
              <li className="px-3 py-3 text-sm text-muted">合うコマンドがありません。</li>
            )}
          </ul>
          <p className="border-t border-line px-3 py-2 text-xs text-muted">↑↓ で選んで Enter。Esc で閉じる。? でショートカットの一覧。</p>
        </div>
      )}
    </dialog>
  )
}

export function Shortcuts() {
  const { state, view, detailId, setDetailId, setView, openItemDialog, toggleCompletion, toggleSelection, isSelected, focus, moveSibling, toggleSide } = useViewer()
  const [menu, setMenu] = useState<{ help: boolean } | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setMenu((open) => (open ? null : { help: false }))
        return
      }
      // Alt + ↑ / ↓ moves the focused task among its siblings (docs/spec/shortcuts.md).
      if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && !isTyping(event.target) && !document.querySelector('dialog[open]')) {
        const id = activeItemId()
        if (id) {
          event.preventDefault()
          moveSibling(id, event.key === 'ArrowUp' ? -1 : 1)
        }
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
      if (document.querySelector('dialog[open]')) return
      const go = (step: number) => {
        const buttons = rowButtons()
        if (!buttons.length) return
        const position = buttons.findIndex((button) => button.contains(document.activeElement) || button.closest('[data-item-id]') === document.activeElement?.closest('[data-item-id]'))
        const next = buttons[position < 0 ? (step > 0 ? 0 : buttons.length - 1) : Math.min(Math.max(position + step, 0), buttons.length - 1)]
        next.focus()
        next.scrollIntoView({ block: 'nearest' })
        if (detailId && next.dataset.itemId) setDetailId(next.dataset.itemId)
      }
      const itemId = activeItemId()
      const found = itemId && state ? findNode(state.projects, itemId) : null
      switch (event.key) {
        case '?':
          event.preventDefault()
          setMenu({ help: true })
          break
        case '/':
          event.preventDefault()
          focus('#searchInput')
          break
        case 'j':
          event.preventDefault()
          go(1)
          break
        case 'k':
          event.preventDefault()
          go(-1)
          break
        case ' ':
          // A focused button already reacts to Space; elsewhere Space opens the active row's detail.
          if (found && (document.activeElement as HTMLElement | null)?.tagName !== 'BUTTON') {
            event.preventDefault()
            setDetailId(detailId === found.item.id ? null : found.item.id)
          }
          break
        case 'e':
          if (found) {
            event.preventDefault()
            openItemDialog(found.item.id)
          }
          break
        case 'x':
          if (found && found.item.type !== 'note') {
            event.preventDefault()
            toggleCompletion(found.item.id, found.item.type === 'done', plainText(found.item.title))
          }
          break
        case 's':
          if (found) {
            event.preventDefault()
            toggleSelection(found.project.id, found.item.id, !isSelected(found.project.id, found.item.id))
          }
          break
        case 't':
          if (view !== 'tasks') setView('tasks')
          break
        case '[':
          event.preventDefault()
          toggleSide('nav')
          break
        case ']':
          event.preventDefault()
          toggleSide('nearby')
          break
        case 'c':
          if (view !== 'calendar') setView('calendar')
          break
        case 'b':
          if (view !== 'board') setView('board')
          break
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [state, view, detailId, setDetailId, setView, openItemDialog, toggleCompletion, toggleSelection, isSelected, focus, moveSibling, toggleSide])

  return (
    <>
      <button
        id="openCommandMenu"
        className="fixed right-3 bottom-3 z-20 inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-bold text-muted shadow-panel transition-colors hover:text-action"
        type="button"
        title="コマンドメニュー（Ctrl / ⌘ + K）。? でショートカットの一覧"
        onClick={() => setMenu({ help: false })}
      >
        <CommandIcon aria-hidden />
        メニュー
      </button>
      <CommandMenu open={Boolean(menu)} initialHelp={Boolean(menu?.help)} onClose={() => setMenu(null)} />
    </>
  )
}
