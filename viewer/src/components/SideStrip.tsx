import { CaretLineLeftIcon, CaretLineRightIcon } from '@phosphor-icons/react'
import { useViewer, type SideState } from '../model'

// A collapsed side column (Linear's sidebar collapse, docs/policies/ui-priority.md): a narrow strip with
// the column's name written vertically. Below the wide breakpoint the nearby list sits above the tabs,
// so its strip is a one-line bar instead.
export function SideStrip({ side, label }: { side: keyof SideState; label: string }) {
  const { toggleSide } = useViewer()
  const Icon = side === 'nav' ? CaretLineRightIcon : CaretLineLeftIcon
  const keyHint = side === 'nav' ? '[' : ']'
  return (
    <button
      id={side === 'nav' ? 'expandNav' : 'expandNearby'}
      className={`side-strip flex w-full items-center gap-2 rounded-md py-2 text-xs font-bold text-muted transition-colors hover:bg-actionSoft hover:text-action ${
        side === 'nav' ? 'lg:h-full lg:flex-col' : 'px-2 wide:h-full wide:flex-col wide:px-0'
      }`}
      type="button"
      aria-expanded={false}
      aria-label={`${label}を開く`}
      title={`開く（${keyHint}）`}
      onClick={() => toggleSide(side)}
    >
      <Icon aria-hidden />
      <span className={side === 'nav' ? '[writing-mode:vertical-rl]' : 'wide:[writing-mode:vertical-rl]'}>{label}</span>
    </button>
  )
}

export function CollapseButton({ side, label }: { side: keyof SideState; label: string }) {
  const { toggleSide } = useViewer()
  const Icon = side === 'nav' ? CaretLineLeftIcon : CaretLineRightIcon
  return (
    <button
      className="side-collapse inline-flex h-6 w-6 items-center justify-center rounded text-muted transition-colors hover:bg-actionSoft hover:text-action"
      type="button"
      aria-expanded
      aria-label={`${label}を畳む`}
      title={`畳む（${side === 'nav' ? '[' : ']'}）`}
      onClick={() => toggleSide(side)}
    >
      <Icon aria-hidden />
    </button>
  )
}
