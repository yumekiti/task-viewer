import { AddForm } from './components/AddForm'
import { Board } from './components/Board'
import { Calendar } from './components/Calendar'
import { DetailPanel } from './components/DetailPanel'
import { EditDialog } from './components/EditDialog'
import { Header } from './components/Header'
import { LoadErrorPanel } from './components/panels'
import { ProjectNav } from './components/ProjectNav'
import { SideStrip } from './components/SideStrip'
import { Shortcuts } from './components/Shortcuts'
import { Table } from './components/Table'
import { TaskTree } from './components/TaskTree'
import { TodayPanel } from './components/TodayPanel'
import { FilterBar, Tabs } from './components/Toolbar'
import { ViewerContext, useViewerModel } from './model'

// Layout rules: docs/policies/ui-priority.md.
// wide (1440px+, defined in index.css): project list | tabs | nearby list, both side columns sticky.
// lg (1024-1439px): project list | nearby list above the tabs.
// Narrower: the nearby list above the tabs in one column; selects replace the project list.
const SIDE = 'min-w-0 lg:sticky lg:top-3 lg:max-h-[calc(100vh-1.5rem)] lg:overflow-y-auto'
// Static class names (Tailwind scans the source) for each combination of collapsed side columns.
const WIDE_COLUMNS: Record<string, string> = {
  oo: 'wide:grid-cols-[13rem_minmax(0,1fr)_17rem]',
  co: 'wide:grid-cols-[2.5rem_minmax(0,1fr)_17rem]',
  oc: 'wide:grid-cols-[13rem_minmax(0,1fr)_2.5rem]',
  cc: 'wide:grid-cols-[2.5rem_minmax(0,1fr)_2.5rem]',
}
export default function App() {
  const model = useViewerModel()
  const { state, loadProblem, filters, view, sides } = model
  const projects = (state?.projects || [])
    .filter((project) => filters.workspace === 'all' || project.workspace === filters.workspace)
    .filter((project) => filters.projectFilter === 'all' || project.id === filters.projectFilter)
  const failed = !state && loadProblem

  return (
    <ViewerContext.Provider value={model}>
      {/* One full-width shell for both tabs, like Linear or Jira: switching tabs never changes the width. */}
      <div id="page" className="flex min-h-screen w-full flex-col px-4 py-3 sm:px-5 lg:px-6">
        <Header />
        <AddForm />
        <main
          id="mainLayout"
          className={`grid min-h-0 min-w-0 flex-1 content-start gap-4 py-3 lg:items-start lg:gap-x-5 ${sides.nav ? 'lg:grid-cols-[2.5rem_minmax(0,1fr)]' : 'lg:grid-cols-[13rem_minmax(0,1fr)]'} ${WIDE_COLUMNS[`${sides.nav ? 'c' : 'o'}${sides.nearby ? 'c' : 'o'}`]}`}
        >
          <aside id="navColumn" aria-label="projects" className={`${SIDE} hidden lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:block lg:border-r lg:border-line ${sides.nav ? 'lg:pr-1' : 'lg:pr-4'} wide:row-span-1`}>
            {sides.nav ? <SideStrip side="nav" label="Projects" /> : <ProjectNav />}
          </aside>
          <aside
            id="nearbyColumn"
            aria-label="nearby"
            className={`min-w-0 border-b border-line pb-3 lg:col-start-2 lg:row-start-1 wide:sticky wide:top-3 wide:col-start-3 wide:max-h-[calc(100vh-1.5rem)] wide:overflow-y-auto wide:border-b-0 wide:border-l wide:pb-0 ${sides.nearby ? 'wide:pl-1' : 'wide:pl-4'}`}
          >
            {sides.nearby ? <SideStrip side="nearby" label={`近いもの（${state?.today.filter((item) => item.due).length ?? 0}件）`} /> : <TodayPanel />}
          </aside>
          <div id="mainSurface" className="min-w-0 lg:col-start-2 lg:row-start-2 wide:row-start-1">
            <section aria-label="tasks">
              <Tabs />
              <FilterBar />
              <section id="projectRoot" className="grid gap-3" role="tabpanel" aria-labelledby="tab-tasks" hidden={view !== 'tasks'}>
                {failed ? <LoadErrorPanel problem={loadProblem} /> : state && view === 'tasks' && <TaskTree projects={projects} />}
              </section>
              <section id="tableRoot" className="min-w-0" role="tabpanel" aria-labelledby="tab-table" hidden={view !== 'table'}>
                {failed ? <LoadErrorPanel problem={loadProblem} /> : state && view === 'table' && <Table projects={projects} />}
              </section>
              <section id="calendarRoot" className="min-w-0" role="tabpanel" aria-labelledby="tab-calendar" hidden={view !== 'calendar'}>
                {failed ? <LoadErrorPanel problem={loadProblem} /> : state && view === 'calendar' && <Calendar projects={projects} />}
              </section>
              <section id="boardRoot" className="min-w-0" role="tabpanel" aria-labelledby="tab-board" hidden={view !== 'board'}>
                {failed ? <LoadErrorPanel problem={loadProblem} /> : state && view === 'board' && <Board projects={projects} />}
              </section>
            </section>
          </div>
        </main>
      </div>
      <EditDialog />
      <DetailPanel />
      <Shortcuts />
    </ViewerContext.Provider>
  )
}
