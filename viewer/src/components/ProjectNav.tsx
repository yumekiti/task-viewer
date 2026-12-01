import { CollapseButton } from './SideStrip'
import { openTaskCount } from '../lib/tree'
import { useViewer } from '../model'

// The side list does the same as the workspace and project selects: choosing a workspace shows all
// of its projects, choosing a project shows only that one. Open counts help pick where to look.
// Wide screens only; narrow screens use the selects instead (docs/policies/ui-priority.md).
export function ProjectNav() {
  const { state, filters, changeFilters } = useViewer()
  const projects = state?.projects || []
  const workspaces = [...new Set(projects.map((project) => project.workspace))]

  const button = (label: string, workspace: string, project: string, count: number | null, depth: number) => {
    const current = filters.workspace === workspace && filters.projectFilter === project
    const indent = depth === 2 ? 'pl-5' : 'pl-2 font-bold'
    const tone = current ? 'bg-actionSoft font-bold text-action' : 'text-ink hover:bg-actionSoft hover:text-action'
    return (
      <button
        className={`project-nav-button flex min-h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md py-1 pr-2 text-left text-sm transition-colors ${indent} ${tone}`}
        type="button"
        data-workspace={workspace}
        data-project={project}
        aria-current={current ? 'true' : undefined}
        onClick={() => changeFilters({ workspace, projectFilter: project })}
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
        {count !== null && (
          <span className="shrink-0 text-xs font-bold text-muted" title="未完了のタスク">
            {count}
          </span>
        )}
      </button>
    )
  }

  return (
    <nav id="projectNav" className="hidden min-w-0 lg:block" aria-labelledby="projectNavTitle">
      <h2 id="projectNavTitle" className="mb-1 flex items-center justify-between text-xs font-bold text-muted">
        Projects
        <CollapseButton side="nav" label="Project一覧" />
      </h2>
      <div id="projectNavList">
        <ul className="grid gap-0.5">
          <li>{button('すべて', 'all', 'all', null, 0)}</li>
          {workspaces.map((name) => (
            <li key={name} className="mt-1">
              {button(name, name, 'all', null, 1)}
              <ul className="grid gap-0.5">
                {projects
                  .filter((project) => project.workspace === name)
                  .map((project) => (
                    <li key={project.id}>{button(project.title, name, project.id, openTaskCount(project.items), 2)}</li>
                  ))}
              </ul>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  )
}
