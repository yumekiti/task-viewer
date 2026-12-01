import { MonitorIcon, MoonIcon, PlusIcon, SunIcon } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { MAX_SELECTIONS } from '../lib/constants'
import { applyTheme, readTheme, THEME_LABELS, THEME_ORDER, type Theme } from '../lib/theme'
import { useViewer } from '../model'

// The header shows only the selected count and a clear-all action, never a Current Context card
// (docs/spec/current-context.md, AGENTS.md "Task Context Policy").
function SelectionSummary() {
  const { selections, state, saveSelections, addFormOpen, setAddFormOpen } = useViewer()
  const count = selections.length
  if (!count) {
    return (
      <div id="selectionSummary" className="flex flex-wrap items-center gap-2 text-xs text-muted" aria-live="polite">
        <span>AIに伝える: 未選択（右端のチェックで選ぶ）</span>
      </div>
    )
  }
  return (
    <div id="selectionSummary" className="flex flex-wrap items-center gap-2 text-xs text-muted" aria-live="polite">
      <span className="font-bold text-action">AIに伝える: {count}件</span>
      {count >= MAX_SELECTIONS && <span>（上限{MAX_SELECTIONS}件）</span>}
      <button id="clearSelections" className="font-bold text-muted underline transition-colors hover:text-action" type="button" onClick={() => saveSelections([])}>
        すべて解除
      </button>
      {state?.addTarget?.ok ? (
        <button
          id="openAddForm"
          className="inline-flex items-center gap-1 font-bold text-action underline transition-colors hover:text-ink"
          type="button"
          aria-expanded={addFormOpen}
          aria-controls="addForm"
          onClick={() => setAddFormOpen(!addFormOpen)}
        >
          <PlusIcon aria-hidden />
          ここに追加
        </button>
      ) : (
        count > 1 && <span>追加するには1件だけ選ぶ</span>
      )}
    </div>
  )
}

function StatusLine() {
  const { status } = useViewer()
  // The undo button is disabled once used; a new message (new id) brings a fresh one.
  const [usedUndo, setUsedUndo] = useState<number | null>(null)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset per message
    setUsedUndo(null)
  }, [status?.id])
  return (
    <div id="statusMessage" className="flex flex-wrap items-center gap-2 text-xs" role="status" aria-live="polite">
      {status && (
        <>
          <span className={`font-bold ${status.tone === 'warn' ? 'text-warn' : 'text-action'}`}>{status.text}</span>
          {status.undo && (
            <button
              id="undoStatus"
              className="font-bold text-muted underline transition-colors hover:text-action"
              type="button"
              disabled={usedUndo === status.id}
              onClick={() => {
                setUsedUndo(status.id)
                status.undo?.()
              }}
            >
              元に戻す
            </button>
          )}
        </>
      )}
    </div>
  )
}

export function Header() {
  const { state } = useViewer()
  return (
    <header className="flex flex-col gap-2 border-b border-line pb-3 md:flex-row md:items-center md:justify-between">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-base font-bold">Task Context</h1>
          <ThemeButton />
        </div>
        <span id="sourceLabel" className="block text-xs text-muted">
          {state?.source || 'data/tasks.db'}
        </span>
      </div>
      <div className="grid gap-1 md:justify-items-end">
        <SelectionSummary />
        <StatusLine />
      </div>
    </header>
  )
}

// Cycles 自動 → ライト → ダーク. The name always says the current setting, so the icon is not the only cue.
function ThemeButton() {
  const [theme, setTheme] = useState<Theme>(readTheme)
  const Icon = theme === 'dark' ? MoonIcon : theme === 'light' ? SunIcon : MonitorIcon
  useEffect(() => {
    const onChange = (event: Event) => setTheme((event as CustomEvent<Theme>).detail)
    window.addEventListener('task-viewer-theme', onChange)
    return () => window.removeEventListener('task-viewer-theme', onChange)
  }, [])
  return (
    <button
      id="themeButton"
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold text-muted transition-colors hover:bg-actionSoft hover:text-action"
      type="button"
      aria-label={`表示の色: ${THEME_LABELS[theme]}（押すと切り替え）`}
      title="表示の色を切り替える"
      onClick={() => {
        const next = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length]
        applyTheme(next)
        setTheme(next)
      }}
    >
      <Icon aria-hidden />
      {theme === 'system' ? '自動' : THEME_LABELS[theme]}
    </button>
  )
}
