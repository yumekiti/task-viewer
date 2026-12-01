import { hasAttributeFilter } from '../lib/filters'
import { useState, type ReactNode } from 'react'
import { AddHereButton, InlineAddForm } from './InlineAdd'
import { PROJECT_STATUS_LABELS } from '../lib/constants'
import { duePillClass, dueText, hasNamedStatus, isOverdue, statusLabel } from '../lib/format'
import { filterItemTree } from '../lib/tree'
import { useViewer } from '../model'
import type { Item, Project } from '../types'
import { DetailButton, EditButton, InlineMarkdown, ItemMeta, ProjectEditButton, SelectBox, StatusControl, Title } from './controls'
import { EmptyDatabasePanel, NoMatchesPanel } from './panels'

const ROW = 'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem_2rem_2.5rem] items-center gap-2 overflow-hidden py-1.5 transition-colors'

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

function ChildNode({ project, item }: { project: Project; item: Item }) {
  const stateClass = { open: 'text-ink', done: 'text-done', note: 'text-muted' }[item.type]
  return (
    <div>
      <div className={`${stateClass} ${ROW} rounded-md hover:bg-actionSoft/40`}>
        <span className="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
          <StatusControl item={item} label={statusLabel(item, 'follow')} />
          <span className="min-w-0">
            <span className={`block text-sm leading-relaxed [overflow-wrap:anywhere] ${item.type === 'note' ? '' : 'font-bold'}`}>
              <Title item={item} stripDue={Boolean(item.due)} />
            </span>
            <ItemMeta item={item} className="mt-1" />
            {item.due && <span className={`mt-2 inline-flex ${duePillClass(item)}`}>{dueText(item)}</span>}
          </span>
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
  return (
    <div className="relative last:mb-0">
      <div className={`${item.type === 'open' ? 'text-ink' : 'text-done'} ${ROW} hover:bg-actionSoft/40`}>
        <span className="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
          <StatusControl item={item} label={statusLabel(item)} />
          <span className="min-w-0">
            <span className="block leading-relaxed font-bold [overflow-wrap:anywhere]">
              <Title item={item} stripDue={Boolean(item.due)} />
            </span>
            <ItemMeta item={item} className="mt-1" />
            {showDuePill && <span className={`mt-1 inline-flex ${duePillClass(item)}`}>{dueText(item)}</span>}
          </span>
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
  return (
    <div className={`${ROW} rounded-md hover:bg-warnSoft/60`}>
      <div className="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
        <span className="whitespace-nowrap text-xs font-bold text-muted">note</span>
        <span className="min-w-0">
          <span className="block leading-relaxed [overflow-wrap:anywhere]">
            <Title item={item} />
          </span>
          <ItemMeta item={item} className="mt-1" />
        </span>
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
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_2rem_2rem_2.5rem] items-start gap-2 rounded-md transition-colors">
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
