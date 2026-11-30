import { AddForm } from './components/AddForm'
import { Board } from './components/Board'
import { EditDialog } from './components/EditDialog'
import { Header } from './components/Header'
import { LoadErrorPanel } from './components/panels'
import { ProjectNav } from './components/ProjectNav'
import { TaskTree } from './components/TaskTree'
import { TodayPanel } from './components/TodayPanel'
import { FilterBar, Tabs } from './components/Toolbar'
import { ViewerContext, useViewerModel } from './model'

// Layout rules: docs/policies/ui-priority.md. On wide screens a sticky left column holds the nearby
// list and the project list on both tabs; narrow screens stack the nearby list above the tabs.
export default function App() {
  const model = useViewerModel()
  const { state, loadProblem, filters, view } = model
  const projects = (state?.projects || [])
    .filter((project) => filters.workspace === 'all' || project.workspace === filters.workspace)
    .filter((project) => filters.projectFilter === 'all' || project.id === filters.projectFilter)
  const failed = !state && loadProblem

  return (
    <ViewerContext.Provider value={model}>
      <div id="page" className="mx-auto flex min-h-screen w-full max-w-[1280px] flex-col px-4 py-3 sm:px-5 lg:px-6">
        <Header />
        <AddForm />
        <main id="mainLayout" className="grid min-h-0 min-w-0 flex-1 content-start gap-3 py-3 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start lg:gap-6">
          <aside
            id="sideColumn"
            className="grid min-w-0 content-start gap-3 lg:sticky lg:top-3 lg:max-h-[calc(100vh-1.5rem)] lg:overflow-y-auto lg:border-r lg:border-line lg:pr-4"
          >
            <TodayPanel />
            <ProjectNav />
          </aside>
          <div id="mainSurface" className="min-w-0">
            <section aria-label="tasks">
              <Tabs />
              <FilterBar />
              <section id="projectRoot" className="grid gap-3" role="tabpanel" aria-labelledby="tab-tasks" hidden={view !== 'tasks'}>
                {failed ? <LoadErrorPanel problem={loadProblem} /> : state && view === 'tasks' && <TaskTree projects={projects} />}
              </section>
              <section id="boardRoot" className="min-w-0" role="tabpanel" aria-labelledby="tab-board" hidden={view !== 'board'}>
                {failed ? <LoadErrorPanel problem={loadProblem} /> : state && view === 'board' && <Board projects={projects} />}
              </section>
            </section>
          </div>
        </main>
      </div>
      <EditDialog />
    </ViewerContext.Provider>
  )
}
