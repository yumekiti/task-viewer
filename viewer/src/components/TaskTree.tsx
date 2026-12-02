import { hasAttributeFilter } from '../lib/filters'
import { useState, type DragEvent, type ReactNode } from 'react'
import { AddHereButton, InlineAddForm } from './InlineAdd'
import { PROJECT_STATUS_LABELS } from '../lib/constants'
import { duePillClass, dueText, hasNamedStatus, isOverdue, statusLabel } from '../lib/format'
import { filterItemTree } from '../lib/tree'
import { useViewer } from '../model'
import type { Item, Project } from '../types'
import { DetailButton, EditButton, InlineMarkdown, ItemMeta, ProjectEditButton, SelectBox, StatusControl, Title } from './controls'
import { EmptyDatabasePanel, NoMatchesPanel } from './panels'

const ROW = 'quiet-row grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem_2rem_2.5rem] items-center gap-2 overflow-hidden py-1.5 transition-colors'

function ChildNodes({ project, items }: { project: Project; items: Item[] }) {
  return (
    <div className="ml-4 border-l border-line pl-3">
      <div className="grid gap-0.5 pt-0.5">
        {items.map((child) => (
          <ChildNode key={child.id} project={project} item={child} />
        ))}
      </div>
    </div>
  )
}

// Title with its properties (priority, labels, start, repeat, due). From lg up they sit on the same line,
// right-aligned, as in Linear's list; on narrower screens they wrap under the title.
function RowBody({ item, titleClass, showDue }: { item: Item; titleClass: string; showDue: boolean }) {
  const hasMeta = Boolean((item.priority && item.priority !== 'normal') || item.tags?.length || item.start || item.recurrence)
  return (
    <span className="min-w-0 lg:flex lg:items-start lg:gap-3">
      <span className={`block min-w-0 [overflow-wrap:anywhere] lg:flex-1 ${titleClass}`}>
        <Title item={item} stripDue={Boolean(item.due)} />
      </span>
      {(hasMeta || showDue) && (
        <span className="row-meta mt-1 flex flex-wrap items-center gap-1 lg:mt-0.5 lg:max-w-[50%] lg:shrink-0 lg:justify-end">
          <ItemMeta item={item} />
          {showDue && <span className={`inline-flex ${duePillClass(item)}`}>{dueText(item)}</span>}
        </span>
      )}
    </span>
  )
}

function ChildNode({ project, item }: { project: Project; item: Item }) {
  const drag = useSiblingDrag(project, item)
  const stateClass = { open: 'text-ink', done: 'text-done', note: 'text-muted' }[item.type]
  return (
    <div>
      <div className={`${stateClass} ${ROW} rounded-md hover:bg-actionSoft/40 ${drag.indicator}`} {...drag.props}>
        <span className="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
          <StatusControl item={item} label={statusLabel(item, item.due ? undefined : '子')} child />
          <RowBody item={item} titleClass={`text-sm leading-relaxed ${item.type === 'note' ? '' : 'font-bold'}`} showDue={Boolean(item.due)} />
        </span>
        <DetailButton item={item} />
        <EditButton item={item} />
        <SelectBox projectId={project.id} itemId={item.id} label={item.title} />
      </div>
      {Boolean(item.children?.length) && <ChildNodes project={project} items={item.children!} />}
    </div>
  )
}

function ActionItem({ project, item }: { project: Project; item: Item }) {
  // The due date is part of the label for plain open tasks; otherwise it gets its own pill.
  const showDuePill = Boolean(item.due) && (hasNamedStatus(item) || item.type === 'done' || isOverdue(item))
  const drag = useSiblingDrag(project, item)
  return (
    <div className="relative last:mb-0">
      <div className={`${item.type === 'open' ? 'text-ink' : 'text-done'} ${ROW} hover:bg-actionSoft/40 ${drag.indicator}`} {...drag.props}>
        <span className="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
          <StatusControl item={item} label={statusLabel(item)} />
          <RowBody item={item} titleClass="leading-relaxed font-bold" showDue={showDuePill} />
        </span>
        <DetailButton item={item} />
        <EditButton item={item} />
        <SelectBox projectId={project.id} itemId={item.id} label={item.title} />
      </div>
      {Boolean(item.children?.length) && <ChildNodes project={project} items={item.children!} />}
    </div>
  )
}

function ProjectNote({ project, item }: { project: Project; item: Item }) {
  const drag = useSiblingDrag(project, item)
  return (
    <div className={`${ROW} rounded-md hover:bg-warnSoft/60 ${drag.indicator}`} {...drag.props}>
      <div className="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
        <StatusControl item={item} label={statusLabel(item)} />
        <RowBody item={item} titleClass="leading-relaxed" showDue={false} />
      </div>
      <DetailButton item={item} />
      <EditButton item={item} />
      <SelectBox projectId={project.id} itemId={item.id} label={item.title} />
    </div>
  )
}

function ProjectSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-bold text-muted">{title}</h3>
      <div className="grid gap-1">{children}</div>
    </section>
  )
}

function ProjectBlock({ project, isEmpty }: { project: Project; isEmpty: boolean }) {
  const { selections } = useViewer()
  const [adding, setAdding] = useState(false)
  const projectActive = selections.some((entry) => entry.projectId === project.id)
  const actions = project.items.filter((item) => item.type !== 'note')
  const notes = project.items.filter((item) => item.type === 'note')
  return (
    <section className={`min-w-0 border-b ${projectActive ? 'border-action' : 'border-line'} pb-3`} aria-labelledby={`project-${project.id}`}>
      <header className="grid gap-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        {/* Same columns as the task rows; the detail slot holds "add here" instead, since projects have no detail. */}
        <div className="quiet-row grid min-w-0 grid-cols-[minmax(0,1fr)_2rem_2rem_2.5rem] items-start gap-2 rounded-md transition-colors">
          <div className="min-w-0">
            <p className="text-xs font-bold text-muted">
              {project.workspace} / {project.id || 'no-id'}
              {project.period ? ` · ${project.period}` : ''}
            </p>
            <h2 id={`project-${project.id}`} className="mt-0.5 text-base font-bold [overflow-wrap:anywhere]">
              {project.title}
              {project.status && project.status !== 'active' && (
                <>
                  {' '}
                  <span className="ml-1 rounded-full bg-doneSoft px-2 py-0.5 align-middle text-xs font-bold text-done">
                    {PROJECT_STATUS_LABELS[project.status] || project.status}
                  </span>
                </>
              )}
            </h2>
            {project.related && (
              <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">
                <InlineMarkdown text={project.related} />
              </p>
            )}
          </div>
          <AddHereButton compact label={`このProjectに追加: ${project.title}`} onClick={() => setAdding(true)} />
          <ProjectEditButton projectId={project.id} title={project.title} />
          <SelectBox projectId={project.id} itemId="" label={project.title} />
        </div>
      </header>
      <div className="grid gap-3 py-1">
        {adding && <InlineAddForm projectId={project.id} label={`${project.title} に追加`} close={() => setAdding(false)} />}
        {actions.length > 0 && (
          <ProjectSection title="Tasks">
            {actions.map((item) => (
              <ActionItem key={item.id} project={project} item={item} />
            ))}
          </ProjectSection>
        )}
        {notes.length > 0 && (
          <ProjectSection title="Notes">
            {notes.map((item) => (
              <ProjectNote key={item.id} project={project} item={item} />
            ))}
          </ProjectSection>
        )}
        {isEmpty && <p className="text-sm text-muted">タスクはまだありません。右端のチェックでこのProjectを選び、ヘッダーの「ここに追加」から追加できます。</p>}
      </div>
    </section>
  )
}

export function TaskTree({ projects }: { projects: Project[] }) {
  const { state, filters, keep } = useViewer()
  const searching = Boolean(filters.query.trim()) || hasAttributeFilter(filters)
  const options = { filter: filters.filter, query: filters.query, priority: filters.priority, tag: filters.tag, due: filters.due, keep }
  const visible = projects
    .map((project) => ({
      project: { ...project, items: filterItemTree(project, project.items, options) },
      isEmpty: project.items.length === 0,
    }))
    // A project with no tasks yet stays visible (unless a search or filter hides it) so it can be selected and filled.
    .filter(({ project, isEmpty }) => project.items.length > 0 || (isEmpty && !searching))

  if (!visible.length) return state?.projects.length ? <NoMatchesPanel /> : <EmptyDatabasePanel />
  return (
    <>
      {visible.map(({ project, isEmpty }) => (
        <ProjectBlock key={project.id} project={project} isEmpty={isEmpty} />
      ))}
    </>
  )
}

// Drag a row among its siblings (docs/spec/editing.md "並べ替え"). Only rows under the same parent, and
// at the top of a Project only the same group (tasks or notes), accept the drop; a line shows where.
let draggedRow: { id: string; key: string } | null = null

function siblingKey(project: Project, item: Item): string {
  return item.parentId ? `${project.id}/${item.parentId}` : `${project.id}//${item.type === 'note' ? 'notes' : 'tasks'}`
}

function useSiblingDrag(project: Project, item: Item) {
  const { placeSibling, setDragging } = useViewer()
  const [place, setPlace] = useState<'before' | 'after' | null>(null)
  const key = siblingKey(project, item)
  const accepts = () => draggedRow !== null && draggedRow.key === key && draggedRow.id !== item.id
  return {
    indicator: place === 'before' ? 'shadow-[inset_0_2px_0_0_var(--color-action)]' : place === 'after' ? 'shadow-[inset_0_-2px_0_0_var(--color-action)]' : '',
    props: {
      draggable: true,
      onDragStart: (event: DragEvent<HTMLElement>) => {
        event.stopPropagation()
        draggedRow = { id: item.id, key }
        event.dataTransfer.setData('text/plain', item.id)
        event.dataTransfer.effectAllowed = 'move'
        setDragging(true)
      },
      onDragEnd: () => {
        draggedRow = null
        setDragging(false)
      },
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!accepts()) return
        event.preventDefault()
        event.stopPropagation()
        const box = event.currentTarget.getBoundingClientRect()
        setPlace(event.clientY < box.top + box.height / 2 ? 'before' : 'after')
      },
      onDragLeave: () => setPlace(null),
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (!accepts() || !place) return
        event.preventDefault()
        event.stopPropagation()
        const id = draggedRow!.id
        draggedRow = null
        setPlace(null)
        setDragging(false)
        placeSibling(id, item.id, place)
      },
    },
  }
}
