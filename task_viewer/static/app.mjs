let state = null;
let filter = "open";
let query = "";
let workspace = "all";
let projectFilter = "all";
// Items toggled in this view stay visible until the filters change, so rows do not shift under the cursor.
const recentlyToggled = new Set();
// Nearby-list rows toggled in place: id -> { item, index } (see todayRows).
const todayKept = new Map();
// Whether the "add to the selected context" form is open.
let addFormOpen = false;
// "tasks" (tree) or "board" (kanban). Kept in the URL hash (#tasks / #board).
const VIEWS = ["tasks", "board"];
let activeView = "tasks";
// Whether the done column shows every card instead of the most recent ones.
let showAllDone = false;
// Auto-refresh: picks up changes made elsewhere (AI/CLI, other tabs). See docs/spec/board.md and ui-priority.
const REFRESH_INTERVAL_MS = 5000;
let writesInFlight = 0;
let dragging = false;
// True while the server cannot be reached; cleared by the next successful load.
let connectionLost = false;

const PERSISTED_FILTERS_KEY = "task-viewer.filters.v1";
const FILTER_VALUES = new Set(["open", "all", "done", "notes"]);

const els = {
  filterButtons: document.querySelectorAll(".filter-button"),
  todayPanel: document.querySelector("#todayPanel"),
  searchInput: document.querySelector("#searchInput"),
  workspaceSelect: document.querySelector("#workspaceSelect"),
  projectSelect: document.querySelector("#projectSelect"),
  projectRoot: document.querySelector("#projectRoot"),
  sourceLabel: document.querySelector("#sourceLabel"),
  selectionSummary: document.querySelector("#selectionSummary"),
  statusMessage: document.querySelector("#statusMessage"),
  addForm: document.querySelector("#addForm"),
  viewTabs: document.querySelectorAll(".view-tab"),
  typeFilters: document.querySelector("#typeFilters"),
  boardRoot: document.querySelector("#boardRoot"),
  editDialog: document.querySelector("#editDialog"),
  mainLayout: document.querySelector("#mainLayout"),
  sideColumn: document.querySelector("#sideColumn"),
  projectNav: document.querySelector("#projectNav"),
  projectNavList: document.querySelector("#projectNavList"),
  mainSurface: document.querySelector("#mainSurface")
};

async function init() {
  restoreFilters();
  activeView = viewFromHash();
  bindEvents();
  await loadState();
  startAutoRefresh();
}

function viewFromHash() {
  const view = location.hash.replace("#", "");
  return VIEWS.includes(view) ? view : "tasks";
}

function setView(view) {
  activeView = VIEWS.includes(view) ? view : "tasks";
  if (location.hash !== `#${activeView}`) history.replaceState(null, "", `#${activeView}`);
  renderTasks();
}

function bindEvents() {
  els.viewTabs.forEach((tab, index) => {
    tab.addEventListener("click", () => setView(tab.dataset.view));
    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      const next = els.viewTabs[(index + (event.key === "ArrowRight" ? 1 : -1) + els.viewTabs.length) % els.viewTabs.length];
      setView(next.dataset.view);
      next.focus();
    });
  });
  window.addEventListener("hashchange", () => setView(viewFromHash()));
  document.querySelector("#addProjectButton").addEventListener("click", () => openProjectDialog(null));

  els.filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      filter = button.dataset.filter;
      filtersChanged();
      renderTasks();
    });
  });

  els.searchInput.addEventListener("input", (event) => {
    query = event.target.value;
    filtersChanged();
    renderTasks();
  });

  els.workspaceSelect.addEventListener("change", (event) => {
    workspace = event.target.value;
    ensureProjectFilterMatchesWorkspace();
    populateProjects();
    filtersChanged();
    renderTasks();
  });

  els.projectSelect.addEventListener("change", (event) => {
    projectFilter = event.target.value;
    filtersChanged();
    renderTasks();
  });
}

async function loadState() {
  let response;
  try {
    response = await fetch("/api/task-state", { cache: "no-store" });
  } catch (_error) {
    handleLoadFailure({ kind: "unreachable" });
    return;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    handleLoadFailure({ kind: "server", message: body.message || `HTTP ${response.status}` });
    return;
  }
  state = await response.json();
  if (connectionLost) {
    connectionLost = false;
    showStatus("サーバーとの接続が戻りました。最新の内容を表示しています。", "ok");
  }
  if (state.source) els.sourceLabel.textContent = state.source;
  normalizeRestoredFilters();
  populateWorkspaces();
  populateProjects();
  renderAll();
}

// Before the first successful load there is nothing to keep, so the failure fills the page.
// After that, the last content stays on screen and the header explains what happened.
function handleLoadFailure(problem) {
  if (!state) {
    renderLoadError(problem);
    return;
  }
  markConnectionLost(problem);
}

function markConnectionLost(problem) {
  if (connectionLost) return;
  connectionLost = true;
  showStatus(
    problem.kind === "unreachable"
      ? "サーバーに接続できません。表示は最後に読み込んだ内容です。docker compose up -d task-viewer で起動すると、自動で読み込み直します。"
      : `タスクを読み込めませんでした（${problem.message}）。表示は最後に読み込んだ内容です。`,
    "warn"
  );
}

function renderAll() {
  renderToday();
  renderTasks();
  renderSelectionSummary();
  renderAddForm();
}

function populateWorkspaces() {
  const workspaces = [...new Set(state.projects.map((project) => project.workspace))];
  els.workspaceSelect.innerHTML =
    '<option value="all">All workspaces</option>' +
    workspaces.map((item) => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join("");
  els.workspaceSelect.value = workspace;
}

function populateProjects() {
  const projects = state.projects.filter((project) => workspace === "all" || project.workspace === workspace);
  const options = projects.map((project) => {
    const label = workspace === "all" ? `${project.workspace} / ${project.title}` : project.title;
    return `<option value="${escapeHtml(project.id)}">${escapeHtml(label)}</option>`;
  });

  els.projectSelect.innerHTML = '<option value="all">All projects</option>' + options.join("");
  els.projectSelect.value = projectFilter;
}

function ensureProjectFilterMatchesWorkspace() {
  if (projectFilter === "all") return;

  const selectedProject = state.projects.find((project) => project.id === projectFilter);
  if (!selectedProject || (workspace !== "all" && selectedProject.workspace !== workspace)) {
    projectFilter = "all";
  }
}

function restoreFilters() {
  const saved = readSavedFilters();
  filter = FILTER_VALUES.has(saved.filter) ? saved.filter : filter;
  query = typeof saved.query === "string" ? saved.query : query;
  workspace = typeof saved.workspace === "string" && saved.workspace ? saved.workspace : workspace;
  projectFilter = typeof saved.projectFilter === "string" && saved.projectFilter ? saved.projectFilter : projectFilter;
  els.searchInput.value = query;
}

function normalizeRestoredFilters() {
  const workspaces = new Set(state.projects.map((project) => project.workspace));
  if (workspace !== "all" && !workspaces.has(workspace)) {
    workspace = "all";
  }
  ensureProjectFilterMatchesWorkspace();
  saveFilters();
}

function saveFilters() {
  try {
    localStorage.setItem(PERSISTED_FILTERS_KEY, JSON.stringify({ filter, query, workspace, projectFilter }));
  } catch (_error) {
    // Storage can be unavailable in private browsing or restricted browser contexts.
  }
}

function readSavedFilters() {
  try {
    return JSON.parse(localStorage.getItem(PERSISTED_FILTERS_KEY) || "{}");
  } catch (_error) {
    return {};
  }
}

// The nearby list only holds open tasks, so a task completed from it would vanish and shift the
// rows under the cursor. Completed rows stay in place (as done) until the filters change.
function todayRows() {
  const rows = state.today.filter((item) => item.due);
  [...todayKept.entries()]
    .sort((a, b) => a[1].index - b[1].index)
    .forEach(([itemId, kept]) => {
      if (rows.some((row) => row.id === itemId)) return;
      const node = findNode(itemId);
      if (!node) return;
      rows.splice(Math.min(kept.index, rows.length), 0, { ...kept.item, type: node.item.type, status: node.item.status });
    });
  return rows;
}

function renderToday() {
  const datedItems = todayRows();

  if (!datedItems.length) {
    els.todayPanel.innerHTML = `<div class="px-4 py-4 text-sm font-bold text-muted">日付つきOpen itemなし</div>`;
    return;
  }

  els.todayPanel.innerHTML = datedItems.map((item) => {
    const done = item.type === "done";
    return `
      <div class="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem_2.5rem] items-center gap-2 overflow-hidden rounded-md border border-transparent px-2 py-2 transition-colors hover:bg-white ${done ? "text-done" : ""}">
        <div class="min-w-0">
          <div class="flex min-w-0 flex-wrap items-center gap-x-2">
            ${renderStatusControl(item, statusLabel(item, "open"))}
            <span class="min-w-0 [overflow-wrap:anywhere] text-xs font-bold text-muted">${escapeHtml(item.workspace)} / ${escapeHtml(item.projectTitle)}</span>
          </div>
          <span class="mt-0.5 block [overflow-wrap:anywhere] text-sm leading-snug">${renderTitle(item, { stripDue: true })}</span>
          ${item.due ? `<span class="mt-2 inline-flex ${duePillClass(item)}">${escapeHtml(formatDate(item.due))}${done ? "" : ` (${escapeHtml(relativeDueLabel(item.due))})`}</span>` : ""}
        </div>
        ${renderEditButton(item)}
        ${renderSelectBox(item.projectId, item.id, item.title)}
      </div>
    `;
  }).join("");
  bindSelectBoxes();
  bindStatusToggles();
  bindEditButtons();
}

function renderTabs() {
  els.viewTabs.forEach((tab) => {
    const active = tab.dataset.view === activeView;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    tab.className = active
      ? "view-tab -mb-px border-b-2 border-action px-1 py-2 text-action"
      : "view-tab -mb-px border-b-2 border-transparent px-1 py-2 text-muted transition-colors hover:text-action";
  });
  els.projectRoot.hidden = activeView !== "tasks";
  els.boardRoot.hidden = activeView !== "board";
  // Open / All / Done / Notes only applies to the tree; the board shows every status as columns.
  els.typeFilters.hidden = activeView !== "tasks";
  // On wide screens the tree gets a right-hand column with the nearby list and the project list,
  // so both stay in view while scrolling the tree; the project list then replaces the workspace
  // and project selects. The board needs the whole width for its five columns, and narrow screens
  // have no room for two columns, so there the nearby list stays above the tabs and the selects stay.
  const twoColumns = activeView === "tasks";
  Object.entries(SIDE_COLUMN_LAYOUT).forEach(([key, names]) =>
    names.forEach((name) => els[key].classList.toggle(name, twoColumns))
  );
  if (twoColumns) renderProjectNav();
}

// Kept as full literals so Tailwind finds them when building app.css.
const SIDE_COLUMN_LAYOUT = {
  mainLayout: ["lg:grid-cols-[minmax(0,1fr)_20rem]", "lg:items-start", "lg:gap-6"],
  sideColumn: [
    "lg:col-start-2", "lg:row-start-1", "lg:sticky", "lg:top-3",
    "lg:max-h-[calc(100vh-1.5rem)]", "lg:overflow-y-auto", "lg:border-l", "lg:pl-4"
  ],
  mainSurface: ["lg:col-start-1", "lg:row-start-1"],
  projectNav: ["lg:block"],
  workspaceSelect: ["lg:hidden"],
  projectSelect: ["lg:hidden"]
};

// The side list does the same as the workspace and project selects: choosing a workspace shows all
// of its projects, choosing a project shows only that one. Open counts help pick where to look.
function renderProjectNav() {
  const workspaces = [...new Set(state.projects.map((project) => project.workspace))];
  const button = (label, target, count, depth) => {
    const current = workspace === target.workspace && projectFilter === target.project;
    const indent = depth === 2 ? "pl-5" : "pl-2 font-bold";
    return `
      <button class="project-nav-button flex min-h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md py-1 pr-2 text-left text-sm transition-colors ${indent} ${current ? "bg-actionSoft font-bold text-action" : "text-ink hover:bg-actionSoft hover:text-action"}"
        type="button" data-workspace="${escapeHtml(target.workspace)}" data-project="${escapeHtml(target.project)}"${current ? ' aria-current="true"' : ""}>
        <span class="min-w-0 [overflow-wrap:anywhere]">${escapeHtml(label)}</span>
        ${count === null ? "" : `<span class="shrink-0 text-xs font-bold text-muted" title="未完了のタスク">${count}</span>`}
      </button>`;
  };
  els.projectNavList.innerHTML = `
    <ul class="grid gap-0.5">
      <li>${button("すべて", { workspace: "all", project: "all" }, null, 0)}</li>
      ${workspaces.map((name) => `
        <li class="mt-1">
          ${button(name, { workspace: name, project: "all" }, null, 1)}
          <ul class="grid gap-0.5">
            ${state.projects.filter((project) => project.workspace === name).map((project) => `
              <li>${button(project.title, { workspace: name, project: project.id }, openTaskCount(project.items), 2)}</li>
            `).join("")}
          </ul>
        </li>
      `).join("")}
    </ul>`;
  els.projectNavList.querySelectorAll(".project-nav-button").forEach((navButton) =>
    navButton.addEventListener("click", () => {
      workspace = navButton.dataset.workspace;
      projectFilter = navButton.dataset.project;
      populateWorkspaces();
      populateProjects();
      filtersChanged();
      renderTasks();
      els.projectNavList.querySelector('[aria-current="true"]')?.focus();
    })
  );
}

function openTaskCount(items) {
  return items.reduce(
    (count, item) => count + (ACTION_KINDS.has(item.kind) && item.type === "open" ? 1 : 0) + openTaskCount(item.children || []),
    0
  );
}

function projectsInScope() {
  return state.projects
    .filter((project) => workspace === "all" || project.workspace === workspace)
    .filter((project) => projectFilter === "all" || project.id === projectFilter);
}

function renderTasks() {
  renderTabs();
  if (activeView === "board") {
    renderBoard();
    return;
  }
  updateFilterButtons();

  const searching = Boolean(query.trim());
  const visibleProjects = projectsInScope()
    .map((project) => ({
      ...project,
      items: filterItemTree(project, project.items),
      isEmpty: project.items.length === 0
    }))
    // A project with no tasks yet stays visible (unless a search hides it) so it can be selected and filled.
    .filter((project) => project.items.length > 0 || (project.isEmpty && !searching));

  if (!visibleProjects.length) {
    els.projectRoot.innerHTML = state.projects.length ? noMatchesPanel() : emptyDatabasePanel();
    bindClearFilters();
    return;
  }

  els.projectRoot.innerHTML = visibleProjects.map(renderProject).join("");
  bindSelectBoxes();
  bindStatusToggles();
  bindEditButtons();
  bindProjectEditButtons();
}

function updateFilterButtons() {
  els.filterButtons.forEach((button) => {
    const active = button.dataset.filter === filter;
    button.className = active
      ? "filter-button border-b-2 border-action px-1 py-1 text-action"
      : "filter-button border-b-2 border-transparent px-1 py-1 text-muted hover:text-action";
  });
}

function renderProject(project) {
  const projectActive = currentSelections().some((entry) => entry.projectId === project.id);
  const actions = project.items.filter((item) => item.type !== "note");
  const notes = project.items.filter((item) => item.type === "note");

  return `
    <section class="min-w-0 border-b ${projectActive ? "border-action" : "border-line"} pb-3" aria-labelledby="project-${escapeHtml(project.id)}">
      <header class="grid gap-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_2rem_2.5rem] items-start gap-2 rounded-md transition-colors">
          <div class="min-w-0">
            <p class="text-xs font-bold text-muted">${escapeHtml(project.workspace)} / ${escapeHtml(project.id || "no-id")}${project.period ? ` · ${escapeHtml(project.period)}` : ""}</p>
            <h2 id="project-${escapeHtml(project.id)}" class="mt-0.5 [overflow-wrap:anywhere] text-base font-bold">${escapeHtml(project.title)}${project.status && project.status !== "active" ? ` <span class="ml-1 align-middle rounded-full bg-doneSoft px-2 py-0.5 text-xs font-bold text-done">${escapeHtml(PROJECT_STATUS_LABELS[project.status] || project.status)}</span>` : ""}</h2>
            ${project.related ? `<p class="mt-1 [overflow-wrap:anywhere] text-xs text-muted">${renderInlineMarkdown(project.related)}</p>` : ""}
          </div>
          ${renderProjectEditButton(project)}
          ${renderSelectBox(project.id, "", project.title)}
        </div>
      </header>
      <div class="grid gap-3 py-1">
        ${actions.length ? renderProjectSection("Tasks", actions.map((item) => renderActionItem(project, item)).join("")) : ""}
        ${notes.length ? renderProjectSection("Notes", notes.map((item) => renderProjectNote(project, item)).join("")) : ""}
        ${project.isEmpty ? `<p class="text-sm text-muted">タスクはまだありません。右端のチェックでこのProjectを選び、ヘッダーの「ここに追加」から追加できます。</p>` : ""}
      </div>
    </section>
  `;
}

function renderProjectSection(title, body) {
  return `
    <section>
      <h3 class="mb-2 text-xs font-bold text-muted">
        ${escapeHtml(title)}
      </h3>
      <div class="grid gap-1">${body}</div>
    </section>
  `;
}

function renderActionItem(project, item) {
  const lineClass = item.type === "open" ? "text-ink" : "text-done";

  return `
    <div class="relative last:mb-0">
      <div class="${lineClass} grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem_2.5rem] items-center gap-2 overflow-hidden py-1.5 transition-colors hover:bg-actionSoft/40">
        <span class="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
          ${renderStatusControl(item, statusLabel(item))}
          <span class="min-w-0">
            <span class="block [overflow-wrap:anywhere] font-bold leading-relaxed">${renderTitle(item, { stripDue: Boolean(item.due) })}</span>
            ${item.due && (hasNamedStatus(item) || item.type === "done" || isOverdue(item)) ? `<span class="mt-1 inline-flex ${duePillClass(item)}">${escapeHtml(dueText(item))}</span>` : ""}
          </span>
        </span>
        ${renderEditButton(item)}
        ${renderSelectBox(project.id, item.id, item.title)}
      </div>
      ${item.children?.length ? renderChildNodes(project, item.children) : ""}
    </div>
  `;
}

function renderChildNodes(project, children) {
  return `
    <div class="ml-4 border-l border-line pl-3">
      <div class="grid gap-0.5 pt-0.5">
        ${children.map((child) => renderChildNode(project, child)).join("")}
      </div>
    </div>
  `;
}

function renderChildNode(project, item) {
  const stateClass = {
    open: "text-ink",
    done: "text-done",
    note: "text-muted"
  }[item.type];
  const label = statusLabel(item, "follow");
  return `
    <div>
      <div class="${stateClass} grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem_2.5rem] items-center gap-2 overflow-hidden rounded-md py-1.5 transition-colors hover:bg-actionSoft/40">
        <span class="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
          ${renderStatusControl(item, label)}
          <span class="min-w-0">
            <span class="block [overflow-wrap:anywhere] text-sm ${item.type === "note" ? "" : "font-bold"} leading-relaxed">${renderTitle(item, { stripDue: Boolean(item.due) })}</span>
            ${item.due ? `<span class="mt-2 inline-flex ${duePillClass(item)}">${escapeHtml(dueText(item))}</span>` : ""}
          </span>
        </span>
        ${renderEditButton(item)}
        ${renderSelectBox(project.id, item.id, item.title)}
      </div>
      ${item.children?.length ? renderChildNodes(project, item.children) : ""}
    </div>
  `;
}

function renderProjectNote(project, item) {
  return `
    <div class="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem_2.5rem] items-center gap-2 overflow-hidden rounded-md py-1.5 transition-colors hover:bg-warnSoft/60">
      <div class="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
        <span class="whitespace-nowrap text-xs font-bold text-muted">note</span>
        <span class="min-w-0">
          <span class="block [overflow-wrap:anywhere] leading-relaxed">${renderTitle(item)}</span>
        </span>
      </div>
      ${renderEditButton(item)}
      ${renderSelectBox(project.id, item.id, item.title)}
    </div>
  `;
}

// Selections are the Projects/Items the user checks to tell AI sessions where they are focused.
const MAX_SELECTIONS = 20;

function currentSelections() {
  return state.context?.selections || [];
}

function sameSelection(entry, projectId, itemId) {
  return entry.projectId === projectId && (entry.itemId || "") === (itemId || "");
}

function isSelected(projectId, itemId = "") {
  return currentSelections().some((entry) => sameSelection(entry, projectId, itemId));
}

function renderSelectBox(projectId, itemId, label) {
  const checked = isSelected(projectId, itemId);
  const atLimit = !checked && currentSelections().length >= MAX_SELECTIONS;
  return `
    <label class="inline-flex h-8 w-8 cursor-pointer items-center justify-center justify-self-end rounded-md transition-colors hover:bg-actionSoft" title="AIに伝える">
      <input class="context-select h-4 w-4 cursor-pointer accent-action" type="checkbox" ${checked ? "checked" : ""} ${atLimit ? "disabled" : ""} data-project-id="${escapeHtml(projectId)}" data-item-id="${escapeHtml(itemId)}" aria-label="AIに伝える: ${escapeHtml(plainText(label))}">
    </label>
  `;
}

function bindSelectBoxes() {
  document.querySelectorAll(".context-select").forEach((input) => {
    if (input.dataset.bound) return;
    input.dataset.bound = "true";
    input.addEventListener("change", () => toggleSelection(input.dataset.projectId, input.dataset.itemId, input.checked));
  });
}

function toggleSelection(projectId, itemId, checked) {
  const others = currentSelections().filter((entry) => !sameSelection(entry, projectId, itemId));
  const next = checked ? [...others, { projectId, itemId }] : others;
  saveSelections(next.slice(0, MAX_SELECTIONS));
}

async function saveSelections(next) {
  const previousContext = state.context;
  state.context = { ...state.context, selections: next };
  renderAll();
  const response = await trackWrite(
    fetch("/api/context", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ selections: next, mode: contextMode(), scope: contextScope() })
    })
  );
  if (!response.ok) {
    state.context = previousContext;
    renderAll();
    return;
  }
  const contextState = await response.json();
  state.context = contextState.context;
  state.selections = contextState.selections;
  state.validation = contextState.validation;
  state.summary = contextState.summary;
  state.today = contextState.today;
  state.addTarget = contextState.addTarget;
  renderAll();
}

function renderSelectionSummary() {
  const count = currentSelections().length;
  if (!count) {
    els.selectionSummary.innerHTML = `<span>AIに伝える: 未選択（右端のチェックで選ぶ）</span>`;
    return;
  }
  const limitNote = count >= MAX_SELECTIONS ? `<span>（上限${MAX_SELECTIONS}件）</span>` : "";
  const addControl = state.addTarget?.ok
    ? `<button id="openAddForm" class="inline-flex items-center gap-1 font-bold text-action underline transition-colors hover:text-ink" type="button" aria-expanded="${addFormOpen}" aria-controls="addForm"><i class="ph ph-plus" aria-hidden="true"></i>ここに追加</button>`
    : count > 1
      ? `<span>追加するには1件だけ選ぶ</span>`
      : "";
  els.selectionSummary.innerHTML = `
    <span class="font-bold text-action">AIに伝える: ${count}件</span>${limitNote}
    <button id="clearSelections" class="font-bold text-muted underline transition-colors hover:text-action" type="button">すべて解除</button>
    ${addControl}
  `;
  document.querySelector("#clearSelections").addEventListener("click", () => saveSelections([]));
  document.querySelector("#openAddForm")?.addEventListener("click", () => {
    addFormOpen = !addFormOpen;
    renderSelectionSummary();
    renderAddForm();
    if (addFormOpen) document.querySelector("#addTitle")?.focus();
  });
}

// "Add to the selected context": the target comes from the server (state.addTarget),
// the same rule the CLI uses for --in-context (docs/spec/current-context.md).

function addTargetLabel(target) {
  return target.parentId ? `${target.projectTitle} > ${plainText(target.parentTitle)}` : `${target.projectTitle}（Project直下）`;
}

function renderAddForm() {
  const target = state.addTarget;
  if (!addFormOpen || !target?.ok) {
    addFormOpen = addFormOpen && Boolean(target?.ok);
    els.addForm.hidden = true;
    els.addForm.innerHTML = "";
    delete els.addForm.dataset.targetKey;
    return;
  }
  const targetKey = `${target.projectId}/${target.parentId || ""}`;
  els.addForm.hidden = false;
  if (els.addForm.dataset.targetKey === targetKey) return; // keep what the user is typing
  els.addForm.dataset.targetKey = targetKey;
  const fieldClass = "h-9 border-b border-line bg-white px-1 text-sm font-normal text-ink outline-none transition-colors focus:border-action";
  els.addForm.innerHTML = `
    <form id="addItemForm" class="grid gap-2 border-b border-line py-3" aria-label="選択中の場所に追加">
      <p class="text-xs text-muted">追加先: <span class="font-bold text-ink">${escapeHtml(addTargetLabel(target))}</span></p>
      <div class="grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_10rem_auto] sm:items-end">
        <label class="grid gap-1 text-xs font-bold text-muted">タイトル
          <input id="addTitle" name="title" class="${fieldClass}" autocomplete="off" maxlength="500" required>
        </label>
        <label class="grid gap-1 text-xs font-bold text-muted">種類
          <select id="addKind" name="kind" class="${fieldClass}">
            <option value="task">タスク</option>
            <option value="note">メモ</option>
          </select>
        </label>
        <label class="grid gap-1 text-xs font-bold text-muted">期限（任意）
          <input id="addDue" name="due" type="date" class="${fieldClass} disabled:opacity-50">
        </label>
        <div class="flex gap-2">
          <button id="addSubmit" class="h-9 rounded-md bg-action px-3 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50" type="submit">追加</button>
          <button id="closeAddForm" class="h-9 rounded-md px-2 text-sm font-bold text-muted transition-colors hover:text-action" type="button">閉じる</button>
        </div>
      </div>
      <p id="addError" class="text-xs font-bold text-warn" role="alert"></p>
    </form>
  `;
  const form = document.querySelector("#addItemForm");
  form.addEventListener("submit", submitAddForm);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeAddForm();
  });
  document.querySelector("#closeAddForm").addEventListener("click", closeAddForm);
  document.querySelector("#addKind").addEventListener("change", (event) => {
    document.querySelector("#addDue").disabled = event.target.value !== "task";
  });
}

function closeAddForm() {
  addFormOpen = false;
  renderAddForm();
  renderSelectionSummary();
  document.querySelector("#openAddForm")?.focus();
}

async function submitAddForm(event) {
  event.preventDefault();
  const target = state.addTarget;
  const titleInput = document.querySelector("#addTitle");
  const kind = document.querySelector("#addKind").value;
  const dueInput = document.querySelector("#addDue");
  const submit = document.querySelector("#addSubmit");
  const errorBox = document.querySelector("#addError");
  const title = titleInput.value.trim();
  errorBox.textContent = "";
  if (!target?.ok) return;
  if (!title) {
    errorBox.textContent = "タイトルを入力してください。";
    titleInput.focus();
    return;
  }
  const operation = { op: "add_item", project: target.projectId, title, kind };
  if (target.parentId) operation.parent = target.parentId;
  if (kind === "task" && dueInput.value) operation.due = dueInput.value;

  submit.disabled = true;
  let response;
  try {
    response = await postOperations([operation]);
  } catch (error) {
    errorBox.textContent = "サーバーに接続できませんでした。";
    submit.disabled = false;
    return;
  }
  if (response.status === 412) {
    await loadState();
    const box = document.querySelector("#addError");
    if (box) box.textContent = "ほかの場所で更新されていたため、最新の内容を読み込みました。追加先を確かめて、もう一度「追加」を押してください。";
    document.querySelector("#addSubmit")?.removeAttribute("disabled");
    return;
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    errorBox.textContent = `追加できませんでした: ${body.message || response.status}`;
    submit.disabled = false;
    return;
  }
  const createdId = body.created?.[0];
  if (createdId) recentlyToggled.add(createdId);
  titleInput.value = "";
  dueInput.value = "";
  submit.disabled = false;
  const where = addTargetLabel(target);
  await loadState();
  showStatus(`「${title}」を ${where} に追加しました。`, "ok", createdId ? () => removeAddedItem(createdId, title) : null);
  document.querySelector("#addTitle")?.focus();
}

async function removeAddedItem(itemId, title) {
  const response = await postOperations([{ op: "delete_item", id: itemId }]).catch(() => null);
  if (!response || !response.ok) {
    if (response?.status === 412) await loadState();
    showStatus(`「${title}」の追加を取り消せませんでした。画面を確かめて、もう一度操作してください。`, "warn");
    return;
  }
  recentlyToggled.delete(itemId);
  await loadState();
  showStatus(`「${title}」の追加を取り消しました。`, "ok");
}

function postOperations(operations) {
  return trackWrite(
    fetch("/api/tasks/operations", {
      method: "POST",
      headers: { "content-type": "application/json", "If-Match": `"rev-${state.revision}"` },
      body: JSON.stringify({ source: "web", operations })
    })
  );
}

async function trackWrite(request) {
  writesInFlight += 1;
  try {
    return await request;
  } finally {
    writesInFlight -= 1;
  }
}

function plainText(value) {
  return String(value || "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();
}

// Completion is toggled from the status label on the left. The checkbox on the right is
// reserved for the AI selection, so the two are never confused (docs/spec/current-context.md).
function renderStatusControl(item, label) {
  if (item.type === "note") {
    return `<span class="whitespace-nowrap text-xs font-bold text-muted">${escapeHtml(label)}</span>`;
  }
  const done = item.type === "done";
  const tone = isOverdue(item) ? "text-red-700" : ["waiting", "blocked", "delegated"].includes(item.status) ? "text-warn" : "text-muted";
  const action = done ? "未完了に戻す" : "完了にする";
  const icon = done ? "ph-arrow-counter-clockwise" : "ph-check-circle";
  return `
    <button class="status-toggle inline-flex min-h-8 items-center gap-1 justify-self-start whitespace-nowrap rounded-md px-1 py-0.5 text-xs font-bold ${tone} transition-colors hover:bg-actionSoft hover:text-action focus-visible:outline focus-visible:outline-2 focus-visible:outline-action disabled:opacity-50" type="button" data-item-id="${escapeHtml(item.id)}" data-done="${done}" data-title="${escapeHtml(plainText(item.title))}" aria-label="${action}: ${escapeHtml(plainText(item.title))}" title="${action}">
      <i class="ph ${icon} text-sm" aria-hidden="true"></i>${escapeHtml(label)}
    </button>
  `;
}

function bindStatusToggles() {
  document.querySelectorAll(".status-toggle").forEach((button) => {
    if (button.dataset.bound) return;
    button.dataset.bound = "true";
    button.addEventListener("click", () => {
      button.disabled = true;
      toggleCompletion(button.dataset.itemId, button.dataset.done === "true", button.dataset.title);
    });
  });
}

async function toggleCompletion(itemId, done, title) {
  const operation = done ? { op: "reopen_item", id: itemId } : { op: "complete_item", id: itemId };
  recentlyToggled.add(itemId);
  const todayIndex = state.today.findIndex((entry) => entry.id === itemId);
  if (todayIndex >= 0 && !todayKept.has(itemId)) todayKept.set(itemId, { item: { ...state.today[todayIndex] }, index: todayIndex });
  let response;
  try {
    response = await postOperations([operation]);
  } catch (error) {
    showStatus("サーバーに接続できませんでした。", "warn");
    renderTasks();
    return;
  }
  if (response.status === 412) {
    await loadState();
    showStatus("ほかの場所で更新されていたため、最新の内容を読み込みました。もう一度操作してください。", "warn");
    return;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    showStatus(`更新できませんでした: ${body.message || response.status}`, "warn");
    renderTasks();
    return;
  }
  await loadState();
  showStatus(done ? `「${title}」を未完了に戻しました。` : `「${title}」を完了にしました。`, "ok", () => toggleCompletion(itemId, !done, title));
  const sameButton = document.querySelector(`.status-toggle[data-item-id="${CSS.escape(itemId)}"]`);
  (sameButton || document.querySelector("#undoStatus"))?.focus();
}

function showStatus(text, tone, undo) {
  const toneClass = tone === "warn" ? "text-warn" : "text-action";
  els.statusMessage.innerHTML = `
    <span class="font-bold ${toneClass}">${escapeHtml(text)}</span>
    ${undo ? `<button id="undoStatus" class="font-bold text-muted underline transition-colors hover:text-action" type="button">元に戻す</button>` : ""}
  `;
  if (undo) {
    document.querySelector("#undoStatus").addEventListener("click", (event) => {
      event.currentTarget.disabled = true;
      undo();
    });
  }
}

function filterItemTree(project, items, includeAll = false) {
  return items
    .map((item) => {
      const selfVisible = includeAll || shouldShow(project, item);
      const children = filterItemTree(project, item.children || [], selfVisible);
      if (selfVisible || children.length) {
        return { ...item, children };
      }
      return null;
    })
    .filter(Boolean);
}

function filtersChanged() {
  recentlyToggled.clear();
  todayKept.clear();
  saveFilters();
}

function shouldShow(project, item) {
  if (recentlyToggled.has(item.id)) return true;
  if (filter === "open" && item.type !== "open") return false;
  if (filter === "done" && item.type !== "done") return false;
  if (filter === "notes" && item.type !== "note") return false;
  return matchesQuery(project, item);
}

function matchesQuery(project, item) {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return true;
  return [project.workspace, project.title, project.id, item.title, item.due, item.id, item.parentId]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(normalizedQuery);
}

// ---------------------------------------------------------------- board (kanban)
// Column rules are specified in docs/spec/board.md.
const BOARD_COLUMNS = [
  { id: "open", label: "未着手", statuses: ["open"] },
  { id: "doing", label: "着手中", statuses: ["doing"] },
  { id: "waiting", label: "待ち・ブロック", statuses: ["waiting", "blocked", "delegated"] },
  { id: "verify", label: "確認", statuses: ["verify"] },
  { id: "done", label: "完了", statuses: ["done", "closed"] }
];
const STATUS_LABELS = {
  open: "未着手",
  doing: "着手中",
  waiting: "待ち",
  blocked: "ブロック",
  delegated: "委任",
  verify: "確認",
  done: "完了",
  closed: "クローズ"
};
const ACTION_KINDS = new Set(["task", "schedule"]);
const DONE_COLUMN_LIMIT = 8;
// Soft work-in-progress guide for the doing column (docs/spec/board.md). Never blocks a move.
const DOING_SOFT_LIMIT = 4;

function boardCards() {
  const cards = [];
  const walk = (project, items, parent) => {
    items.forEach((item) => {
      if (ACTION_KINDS.has(item.kind) && matchesQuery(project, item)) {
        const actionChildren = (item.children || []).filter((child) => ACTION_KINDS.has(child.kind));
        cards.push({
          project,
          item,
          parent,
          openChildren: actionChildren.filter((child) => child.type === "open").length,
          totalChildren: actionChildren.length
        });
      }
      walk(project, item.children || [], item);
    });
  };
  projectsInScope().forEach((project) => walk(project, project.items, null));
  return cards;
}

function compareByDue(a, b) {
  const dueA = a.item.due || "9999-99-99";
  const dueB = b.item.due || "9999-99-99";
  return dueA.localeCompare(dueB);
}

function renderBoard() {
  if (!state.projects.length) {
    els.boardRoot.innerHTML = emptyDatabasePanel();
    return;
  }
  const cards = boardCards();
  const filtering = Boolean(query.trim()) || workspace !== "all" || projectFilter !== "all";
  if (!cards.length && filtering) {
    els.boardRoot.innerHTML = noMatchesPanel();
    bindClearFilters();
    return;
  }
  const columns = BOARD_COLUMNS.map((column) => {
    const inColumn = cards.filter((card) => column.statuses.includes(card.item.status));
    if (column.id === "done") {
      inColumn.sort((a, b) => (b.item.completed || "").localeCompare(a.item.completed || ""));
    } else {
      inColumn.sort(compareByDue);
    }
    return { column, cards: inColumn };
  });

  els.boardRoot.innerHTML = `
    <p class="mb-2 text-xs text-muted">カードはドラッグするか、カードの「移動先」で別の列に移せます。</p>
    <div class="grid snap-x auto-cols-[minmax(11rem,1fr)] grid-flow-col gap-2 overflow-x-auto pb-2">
      ${columns.map(renderBoardColumn).join("")}
    </div>
  `;
  bindSelectBoxes();
  bindBoardMoves();
  bindEditButtons();
  document.querySelector("#toggleDoneCards")?.addEventListener("click", () => {
    showAllDone = !showAllDone;
    renderBoard();
  });
}

function bindBoardMoves() {
  document.querySelectorAll(".board-move").forEach((select) => {
    select.addEventListener("change", () => {
      const column = BOARD_COLUMNS.find((entry) => entry.id === select.value);
      if (column) moveItem(select.dataset.itemId, select.dataset.status, column.statuses[0], select.dataset.title, column.label);
    });
  });
  document.querySelectorAll(".board-card").forEach((card) => {
    card.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("text/plain", card.dataset.itemId);
      event.dataTransfer.effectAllowed = "move";
      dragging = true;
      card.classList.add("opacity-50");
    });
    card.addEventListener("dragend", () => {
      dragging = false;
      card.classList.remove("opacity-50");
    });
  });
  document.querySelectorAll(".board-column").forEach((column) => {
    column.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      column.classList.add("ring-2", "ring-action");
    });
    column.addEventListener("dragleave", (event) => {
      if (!column.contains(event.relatedTarget)) column.classList.remove("ring-2", "ring-action");
    });
    column.addEventListener("drop", (event) => {
      event.preventDefault();
      column.classList.remove("ring-2", "ring-action");
      const card = document.querySelector(`.board-card[data-item-id="${CSS.escape(event.dataTransfer.getData("text/plain"))}"]`);
      const target = BOARD_COLUMNS.find((entry) => entry.id === column.dataset.column);
      if (card && target) moveItem(card.dataset.itemId, card.dataset.status, target.statuses[0], card.dataset.title, target.label);
    });
  });
}

// Moving a card changes its status. The store applies the same rules as anywhere else
// (completed date when entering done, cleared when leaving it).
async function moveItem(itemId, fromStatus, toStatus, title, label) {
  const sameColumn = BOARD_COLUMNS.some((column) => column.statuses.includes(fromStatus) && column.statuses.includes(toStatus));
  if (fromStatus === toStatus || sameColumn) {
    renderBoard();
    return;
  }
  const response = await postOperations([{ op: "update_item", id: itemId, status: toStatus }]).catch(() => null);
  if (!response) {
    showStatus("サーバーに接続できませんでした。", "warn");
    renderBoard();
    return;
  }
  if (response.status === 412) {
    await loadState();
    showStatus("ほかの場所で更新されていたため、最新の内容を読み込みました。もう一度操作してください。", "warn");
    return;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    showStatus(`移動できませんでした: ${body.message || response.status}`, "warn");
    renderBoard();
    return;
  }
  await loadState();
  const fromLabel = STATUS_LABELS[fromStatus] || fromStatus;
  showStatus(`「${title}」を「${label}」に移しました。`, "ok", () => moveItem(itemId, toStatus, fromStatus, title, fromLabel));
  document.querySelector(`.board-move[data-item-id="${CSS.escape(itemId)}"]`)?.focus();
}

function renderBoardColumn({ column, cards }) {
  const isDone = column.id === "done";
  const visible = isDone && !showAllDone ? cards.slice(0, DONE_COLUMN_LIMIT) : cards;
  const hidden = cards.length - visible.length;
  const more = isDone && cards.length > DONE_COLUMN_LIMIT
    ? `<button id="toggleDoneCards" class="px-1 py-1 text-left text-xs font-bold text-muted underline transition-colors hover:text-action" type="button">${showAllDone ? "最近のものだけ表示" : `ほか${hidden}件を表示`}</button>`
    : "";
  return `
    <section class="board-column flex min-w-0 snap-start flex-col gap-2 rounded-md bg-paper p-2" data-column="${column.id}" aria-labelledby="column-${column.id}">
      <h3 id="column-${column.id}" class="flex items-center justify-between px-1 text-xs font-bold text-muted">
        <span>${escapeHtml(column.label)}</span><span>${cards.length}</span>
      </h3>
      ${column.id === "doing" && cards.length >= DOING_SOFT_LIMIT ? `<p class="board-wip-note rounded bg-warnSoft px-2 py-1 text-xs font-bold text-warn" role="note">着手中が${cards.length}件あります。終わらせるか「待ち・ブロック」に移すと、次に進めやすくなります。</p>` : ""}
      <ul class="grid gap-2" role="list">
        ${visible.length ? visible.map(renderBoardCard).join("") : `<li class="px-1 py-2 text-xs text-muted">なし</li>`}
      </ul>
      ${more}
    </section>
  `;
}

function renderBoardCard({ project, item, parent, openChildren, totalChildren }) {
  const done = item.type === "done";
  const path = parent ? `${project.title} > ${plainText(parent.title)}` : project.title;
  const subStatus = ["waiting", "blocked", "delegated", "closed"].includes(item.status)
    ? `<span class="rounded-full bg-warnSoft px-2 py-0.5 text-xs font-bold text-warn">${escapeHtml(STATUS_LABELS[item.status])}</span>`
    : "";
  const due = item.due ? `<span class="${duePillClass(item)}">${escapeHtml(dueText(item))}</span>` : "";
  const children = totalChildren
    ? `<span class="inline-flex items-center gap-1 text-xs text-muted"><i class="ph ph-list-checks" aria-hidden="true"></i>子 ${totalChildren - openChildren}/${totalChildren}</span>`
    : "";
  const columnId = BOARD_COLUMNS.find((column) => column.statuses.includes(item.status))?.id || "open";
  const title = plainText(item.title);
  const moveOptions = BOARD_COLUMNS.map(
    (column) => `<option value="${column.id}" ${column.id === columnId ? "selected" : ""}>${escapeHtml(column.label)}</option>`
  ).join("");
  return `
    <li class="board-card grid min-w-0 cursor-grab grid-cols-[minmax(0,1fr)_2rem] gap-1 rounded-md border border-line bg-white p-2 active:cursor-grabbing ${done ? "text-done" : "text-ink"}" draggable="true" data-item-id="${escapeHtml(item.id)}" data-status="${escapeHtml(item.status)}" data-title="${escapeHtml(title)}">
      <div class="min-w-0">
        <p class="truncate text-xs text-muted" title="${escapeHtml(path)}">${escapeHtml(path)}</p>
        <p class="mt-0.5 text-sm font-bold leading-snug [overflow-wrap:anywhere]">${renderTitle(item, { stripDue: Boolean(item.due) })}</p>
        ${subStatus || due || children ? `<div class="mt-1.5 flex flex-wrap items-center gap-1.5">${subStatus}${due}${children}</div>` : ""}
        <label class="mt-1.5 flex items-center gap-1 text-xs text-muted">
          <span class="shrink-0">移動先</span>
          <select class="board-move h-7 min-w-0 flex-1 cursor-pointer border-b border-line bg-white text-xs text-ink outline-none transition-colors focus:border-action" data-item-id="${escapeHtml(item.id)}" data-status="${escapeHtml(item.status)}" data-title="${escapeHtml(title)}" aria-label="移動先: ${escapeHtml(title)}">${moveOptions}</select>
        </label>
      </div>
      <div class="grid content-start justify-items-end gap-1">
        ${renderSelectBox(project.id, item.id, item.title)}
        ${renderEditButton(item)}
      </div>
    </li>
  `;
}


function contextMode() {
  return state.context?.mode || "focus";
}

function contextScope() {
  return state.context?.scope || "item-subtree";
}

// A status other than plain open/done is shown by name, so waiting or blocked work is not hidden as "open".
// Overdue is spelled out ("期限切れ"), never shown by color alone.
function isOverdue(item) {
  return Boolean(item.due) && item.type === "open" && item.due < todayDateString();
}

function dueText(item) {
  return isOverdue(item) ? `${formatDate(item.due)} 期限切れ` : formatDate(item.due);
}

function hasNamedStatus(item) {
  return item.type !== "note" && Boolean(item.status) && !["open", "done"].includes(item.status);
}

function statusLabel(item, openLabel) {
  if (item.type === "note") return "note";
  if (hasNamedStatus(item)) return STATUS_LABELS[item.status] || item.status;
  if (item.type === "done") return "done";
  if (isOverdue(item)) return "期限切れ";
  return openLabel ?? (item.due ? formatDate(item.due) : "open");
}

function duePillClass(item) {
  if (!item.due) return "";
  if (item.type === "done") return "rounded-full bg-doneSoft px-2 py-0.5 text-xs font-bold text-done";
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
  if (item.due < today) return "rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-red-700";
  if (item.due === today) return "rounded-full bg-actionSoft px-2 py-0.5 text-xs font-bold text-action";
  return "rounded-full bg-doneSoft px-2 py-0.5 text-xs font-bold text-done";
}

function formatDate(value) {
  return String(value || "").replaceAll("-", "/");
}

function relativeDueLabel(value) {
  const diff = daysBetween(todayDateString(), String(value || ""));
  if (!Number.isFinite(diff)) return "";
  if (diff < 0) return `${Math.abs(diff)}日前`;
  if (diff === 0) return "今日";
  if (diff === 1) return "明日";
  return `あと${diff}日`;
}

function todayDateString() {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
}

function daysBetween(fromDate, toDate) {
  return dayNumber(toDate) - dayNumber(fromDate);
}

function dayNumber(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return NaN;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000);
}

function renderTitle(item, options = {}) {
  return renderInlineMarkdown(displayRawTitle(item, options));
}

function displayRawTitle(item, options = {}) {
  const title = String(item?.title || "").trim();
  if (!options.stripDue || !item?.due) return title;

  const compactDue = formatDate(item.due);
  return title
    .replace(new RegExp(`^${escapeRegExp(compactDue)}\\s*`), "")
    .replace(new RegExp(`^${escapeRegExp(item.due)}\\s*`), "")
    .trim() || title;
}

function renderInlineMarkdown(value) {
  return escapeHtml(value).replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, url) => {
    const safeUrl = sanitizeHref(url);
    if (!safeUrl) return label;
    return `<a class="font-bold text-action underline underline-offset-2 hover:text-ink" href="${safeUrl}" target="_blank" rel="noreferrer">${label}</a>`;
  });
}

function sanitizeHref(value) {
  const href = String(value || "").trim();
  if (/^(https?:\/\/|\/)/.test(href)) return escapeHtml(href);
  return "";
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderLoadError(problem) {
  const unreachable = problem.kind === "unreachable";
  const panel = `
    <div class="grid gap-2 rounded-md border border-warn/30 bg-warnSoft/50 p-4 text-sm" role="alert">
      <p class="font-bold text-warn">${unreachable ? "サーバーに接続できません。" : "タスクを読み込めませんでした。"}</p>
      <p>${unreachable ? "サーバーを起動してください。起動すると自動で読み込み直します。" : escapeHtml(problem.message)}</p>
      ${unreachable ? `<code class="justify-self-start rounded bg-white px-2 py-1 text-xs">docker compose up -d task-viewer</code>` : ""}
      <button class="retry-load justify-self-start rounded-md border border-line bg-white px-3 py-1.5 text-sm font-bold transition-colors hover:text-action" type="button">再読み込み</button>
    </div>
  `;
  els.projectRoot.innerHTML = panel;
  els.boardRoot.innerHTML = panel;
  els.todayPanel.innerHTML = "";
  document.querySelectorAll(".retry-load").forEach((button) => button.addEventListener("click", loadState));
}

// Shown when the database has no projects yet (a fresh setup).
function emptyDatabasePanel() {
  return `
    <div class="grid gap-2 rounded-md border border-line bg-paper p-4 text-sm">
      <p class="font-bold">タスクがまだ登録されていません。</p>
      <p class="text-muted">次のどれかで始められます（コマンドはリポジトリのフォルダで実行）。</p>
      <ul class="grid gap-2">
        <li>以前のMarkdownのタスクを取り込む:<br><code class="rounded bg-white px-2 py-1 text-xs">docker compose exec task-viewer python3 -m task_viewer.import_markdown</code></li>
        <li>サンプルで試す:<br><code class="rounded bg-white px-2 py-1 text-xs">docker compose exec task-viewer python3 -m task_viewer.import_markdown --task-file data/samples/2026h2.example.md</code></li>
        <li>AIやCLIでProjectを作る:<br><code class="rounded bg-white px-2 py-1 text-xs">docker compose exec task-viewer python3 -m task_viewer.tasks add-project "名前" --workspace work</code></li>
      </ul>
    </div>
  `;
}

// Shown when filters hide everything; one click brings every task back.
function noMatchesPanel() {
  return `
    <div class="grid justify-items-center gap-2 py-6 text-center text-sm text-muted">
      <p>絞り込みの条件に合う項目がありません。</p>
      <button class="clear-filters rounded-md border border-line bg-white px-3 py-1.5 font-bold text-ink transition-colors hover:text-action" type="button">絞り込みを解除</button>
    </div>
  `;
}

function bindClearFilters() {
  document.querySelectorAll(".clear-filters").forEach((button) =>
    button.addEventListener("click", () => {
      query = "";
      workspace = "all";
      projectFilter = "all";
      filter = "all";
      els.searchInput.value = "";
      populateWorkspaces();
      populateProjects();
      filtersChanged();
      renderTasks();
      els.searchInput.focus();
    })
  );
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}


// ------------------------------------------------------------- editing
// Spec: docs/spec/editing.md. Deletion has no confirmation dialog; it is undone with "元に戻す".
const ACTION_STATUS_ORDER = ["open", "doing", "waiting", "blocked", "delegated", "verify", "done", "closed"];
const REFERENCE_STATUS_ORDER = ["context", "waiting", "delegated", "verify", "closed"];
const REFERENCE_STATUS_LABELS = { context: "メモ", waiting: "待ち", delegated: "委任", verify: "確認", closed: "クローズ" };

function renderEditButton(item) {
  const title = plainText(item.title);
  return `
    <button class="edit-item inline-flex h-8 w-8 items-center justify-center justify-self-end rounded-md text-muted transition-colors hover:bg-actionSoft hover:text-action focus-visible:outline focus-visible:outline-2 focus-visible:outline-action" type="button" data-item-id="${escapeHtml(item.id)}" aria-label="編集: ${escapeHtml(title)}" title="編集">
      <i class="ph ph-pencil-simple" aria-hidden="true"></i>
    </button>
  `;
}

function bindEditButtons() {
  document.querySelectorAll(".edit-item").forEach((button) => {
    if (button.dataset.bound) return;
    button.dataset.bound = "true";
    button.addEventListener("click", () => openEditDialog(button.dataset.itemId));
  });
}

function findNode(itemId) {
  for (const project of state.projects) {
    const stack = [{ items: project.items, parent: null }];
    while (stack.length) {
      const { items, parent } = stack.pop();
      const index = items.findIndex((entry) => entry.id === itemId);
      if (index >= 0) return { project, item: items[index], parent, siblings: items, index };
      items.forEach((entry) => stack.push({ items: entry.children || [], parent: entry }));
    }
  }
  return null;
}

function openEditDialog(itemId) {
  const found = findNode(itemId);
  if (!found) return;
  const { item } = found;
  const isAction = ACTION_KINDS.has(item.kind);
  const statuses = isAction ? ACTION_STATUS_ORDER : REFERENCE_STATUS_ORDER;
  const labels = isAction ? STATUS_LABELS : REFERENCE_STATUS_LABELS;
  const hasChildren = (item.children || []).length > 0;
  const fieldClass = "h-9 w-full border-b border-line bg-white px-1 text-sm text-ink outline-none transition-colors focus:border-action";
  els.editDialog.innerHTML = `
    <form id="editForm" class="grid gap-3 p-4" method="dialog">
      <h2 id="editDialogTitle" class="text-base font-bold">${isAction ? "タスクを編集" : "メモを編集"}</h2>
      <p class="truncate text-xs text-muted">${escapeHtml(found.project.title)}${found.parent ? ` > ${escapeHtml(plainText(found.parent.title))}` : ""}</p>
      <label class="grid gap-1 text-xs font-bold text-muted">タイトル
        <input id="editTitle" class="${fieldClass}" value="${escapeHtml(item.title)}" maxlength="500" required autocomplete="off">
      </label>
      <div class="grid gap-3 ${isAction ? "sm:grid-cols-2" : ""}">
        <label class="grid gap-1 text-xs font-bold text-muted">状態
          <select id="editStatus" class="${fieldClass}">
            ${statuses.map((status) => `<option value="${status}" ${status === item.status ? "selected" : ""}>${escapeHtml(labels[status] || status)}</option>`).join("")}
          </select>
        </label>
        ${isAction ? `<label class="grid gap-1 text-xs font-bold text-muted">期限（空にすると期限なし）
          <input id="editDue" type="date" class="${fieldClass}" value="${escapeHtml(item.due || "")}">
        </label>` : ""}
      </div>
      <p id="editError" class="text-xs font-bold text-warn" role="alert"></p>
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <button id="editDelete" class="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm font-bold text-warn transition-colors hover:bg-warnSoft disabled:cursor-not-allowed disabled:opacity-50" type="button" ${hasChildren ? 'disabled aria-describedby="editDeleteNote"' : ""}>
          <i class="ph ph-trash" aria-hidden="true"></i>削除
        </button>
        <div class="flex gap-2">
          <button id="editCancel" class="h-9 rounded-md px-3 text-sm font-bold text-muted transition-colors hover:text-action" type="button">キャンセル</button>
          <button class="h-9 rounded-md bg-action px-3 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50" type="submit">保存</button>
        </div>
      </div>
      ${hasChildren ? `<p id="editDeleteNote" class="-mt-1 text-xs text-muted">子があるため削除できません。先に子を移動か削除してください。</p>` : ""}
    </form>
  `;
  const opener = document.activeElement;
  els.editDialog.onclose = () => {
    const sameButton = document.querySelector(`.edit-item[data-item-id="${CSS.escape(itemId)}"]`);
    (sameButton || opener)?.focus?.({ preventScroll: true });
  };
  document.querySelector("#editForm").addEventListener("submit", (event) => {
    event.preventDefault();
    saveEdit(found, isAction);
  });
  document.querySelector("#editCancel").addEventListener("click", () => els.editDialog.close());
  document.querySelector("#editDelete").addEventListener("click", () => deleteFromDialog(found));
  els.editDialog.showModal();
  document.querySelector("#editTitle").focus();
}

async function saveEdit(found, isAction) {
  const { item } = found;
  const title = document.querySelector("#editTitle").value.trim();
  const status = document.querySelector("#editStatus").value;
  const due = isAction ? document.querySelector("#editDue").value : "";
  const errorBox = document.querySelector("#editError");
  if (!title) {
    errorBox.textContent = "タイトルを入力してください。";
    document.querySelector("#editTitle").focus();
    return;
  }
  const change = { op: "update_item", id: item.id };
  const undo = { op: "update_item", id: item.id };
  if (title !== item.title) {
    change.title = title;
    undo.title = item.title;
  }
  if (status !== item.status) {
    change.status = status;
    undo.status = item.status;
  }
  if (isAction && due !== (item.due || "")) {
    change.due = due || null;
    undo.due = item.due || null;
  }
  if (Object.keys(change).length === 2) {
    els.editDialog.close();
    return;
  }
  const ok = await applyOperations([change], errorBox);
  if (!ok) return;
  els.editDialog.close();
  showStatus(`「${plainText(title)}」を更新しました。`, "ok", () => applyOperations([undo]).then((done) => done && showStatus("更新を元に戻しました。", "ok")));
}

async function deleteFromDialog(found) {
  const { project, item, parent, siblings, index } = found;
  const errorBox = document.querySelector("#editError");
  // Read the full row first so undo can restore owner, tags, and the other fields the tree does not carry.
  const full = await fetch("/api/tasks", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => data?.items.find((entry) => entry.id === item.id))
    .catch(() => null);
  const restore = { op: "add_item", project: project.id, id: item.id, title: item.title, kind: item.kind, status: item.status };
  if (parent) restore.parent = parent.id;
  restore.position = index > 0 ? { after: siblings[index - 1].id } : "first";
  if (full) {
    for (const field of ["due", "start", "priority", "owner", "assignee", "recurrence", "blockedBy", "tags"]) {
      if (full[field] !== null && full[field] !== undefined) restore[field] = full[field];
    }
  } else if (item.due) {
    restore.due = item.due;
  }
  const ok = await applyOperations([{ op: "delete_item", id: item.id }], errorBox);
  if (!ok) return;
  recentlyToggled.delete(item.id);
  els.editDialog.close();
  const title = plainText(item.title);
  showStatus(`「${title}」を削除しました。`, "ok", () => applyOperations([restore]).then((done) => done && showStatus(`「${title}」を元に戻しました。`, "ok")));
}

// --- projects (docs/spec/editing.md "Projects")
const PROJECT_STATUS_ORDER = ["active", "not-started", "waiting", "blocked", "mostly-done", "recurring", "low-priority", "closed"];
const PROJECT_STATUS_LABELS = {
  active: "進行中",
  "not-started": "未着手",
  waiting: "待ち",
  blocked: "ブロック",
  "mostly-done": "ほぼ完了",
  recurring: "定常",
  "low-priority": "低優先",
  closed: "クローズ"
};
const NEW_WORKSPACE = "__new__";

function renderProjectEditButton(project) {
  return `
    <button class="edit-project inline-flex h-8 w-8 items-center justify-center justify-self-end rounded-md text-muted transition-colors hover:bg-actionSoft hover:text-action focus-visible:outline focus-visible:outline-2 focus-visible:outline-action" type="button" data-project-id="${escapeHtml(project.id)}" aria-label="Projectを編集: ${escapeHtml(project.title)}" title="Projectを編集">
      <i class="ph ph-pencil-simple" aria-hidden="true"></i>
    </button>
  `;
}

function bindProjectEditButtons() {
  document.querySelectorAll(".edit-project").forEach((button) => {
    if (button.dataset.bound) return;
    button.dataset.bound = "true";
    button.addEventListener("click", () => openProjectDialog(button.dataset.projectId));
  });
}

function openProjectDialog(projectId) {
  const project = projectId ? state.projects.find((entry) => entry.id === projectId) : null;
  const workspaces = [...new Set(state.projects.map((entry) => entry.workspace))];
  const current = project?.workspace || workspaces[0] || NEW_WORKSPACE;
  const hasItems = Boolean(project && project.items.length);
  const fieldClass = "h-9 w-full border-b border-line bg-white px-1 text-sm text-ink outline-none transition-colors focus:border-action";
  els.editDialog.innerHTML = `
    <form id="projectForm" class="grid gap-3 p-4" method="dialog">
      <h2 id="editDialogTitle" class="text-base font-bold">${project ? "Projectを編集" : "Projectを追加"}</h2>
      <label class="grid gap-1 text-xs font-bold text-muted">タイトル
        <input id="projectTitle" class="${fieldClass}" value="${escapeHtml(project?.title || "")}" maxlength="200" required autocomplete="off">
      </label>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="grid gap-1 text-xs font-bold text-muted">Workspace
          <select id="projectWorkspace" class="${fieldClass}">
            ${workspaces.map((entry) => `<option value="${escapeHtml(entry)}" ${entry === current ? "selected" : ""}>${escapeHtml(entry)}</option>`).join("")}
            <option value="${NEW_WORKSPACE}" ${current === NEW_WORKSPACE ? "selected" : ""}>新しいWorkspace…</option>
          </select>
        </label>
        <label id="newWorkspaceField" class="grid gap-1 text-xs font-bold text-muted" ${current === NEW_WORKSPACE ? "" : "hidden"}>新しいWorkspaceのID（英小文字・数字・ハイフン）
          <input id="projectNewWorkspace" class="${fieldClass}" placeholder="work" autocomplete="off" pattern="[a-z0-9][a-z0-9-]*">
        </label>
        ${project ? `<label class="grid gap-1 text-xs font-bold text-muted">状態
          <select id="projectStatus" class="${fieldClass}">
            ${PROJECT_STATUS_ORDER.map((status) => `<option value="${status}" ${status === project.status ? "selected" : ""}>${escapeHtml(PROJECT_STATUS_LABELS[status])}</option>`).join("")}
          </select>
        </label>` : ""}
        <label class="grid gap-1 text-xs font-bold text-muted">期（任意。例: 2026h2）
          <input id="projectPeriod" class="${fieldClass}" value="${escapeHtml(project?.period || "")}" autocomplete="off">
        </label>
      </div>
      <p id="editError" class="text-xs font-bold text-warn" role="alert"></p>
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        ${project ? `<button id="projectDelete" class="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm font-bold text-warn transition-colors hover:bg-warnSoft disabled:cursor-not-allowed disabled:opacity-50" type="button" ${hasItems ? 'disabled aria-describedby="projectDeleteNote"' : ""}><i class="ph ph-trash" aria-hidden="true"></i>削除</button>` : "<span></span>"}
        <div class="flex gap-2">
          <button id="editCancel" class="h-9 rounded-md px-3 text-sm font-bold text-muted transition-colors hover:text-action" type="button">キャンセル</button>
          <button class="h-9 rounded-md bg-action px-3 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50" type="submit">${project ? "保存" : "追加"}</button>
        </div>
      </div>
      ${hasItems ? `<p id="projectDeleteNote" class="-mt-1 text-xs text-muted">タスクやメモがあるため削除できません。終わったProjectは状態を「クローズ」にします。</p>` : ""}
    </form>
  `;
  const opener = document.activeElement;
  els.editDialog.onclose = () => opener?.focus?.({ preventScroll: true });
  const workspaceSelect = document.querySelector("#projectWorkspace");
  workspaceSelect.addEventListener("change", () => {
    document.querySelector("#newWorkspaceField").hidden = workspaceSelect.value !== NEW_WORKSPACE;
  });
  document.querySelector("#projectForm").addEventListener("submit", (event) => {
    event.preventDefault();
    saveProject(project, workspaces);
  });
  document.querySelector("#editCancel").addEventListener("click", () => els.editDialog.close());
  document.querySelector("#projectDelete")?.addEventListener("click", () => deleteProject(project));
  els.editDialog.showModal();
  document.querySelector("#projectTitle").focus();
}

async function saveProject(project, workspaces) {
  const errorBox = document.querySelector("#editError");
  const title = document.querySelector("#projectTitle").value.trim();
  const period = document.querySelector("#projectPeriod").value.trim();
  let workspace = document.querySelector("#projectWorkspace").value;
  if (!title) {
    errorBox.textContent = "タイトルを入力してください。";
    return;
  }
  const operations = [];
  if (workspace === NEW_WORKSPACE) {
    workspace = document.querySelector("#projectNewWorkspace").value.trim();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(workspace)) {
      errorBox.textContent = "新しいWorkspaceのIDは、英小文字・数字・ハイフンで入力してください（例: work）。";
      document.querySelector("#projectNewWorkspace").focus();
      return;
    }
    if (!workspaces.includes(workspace)) operations.push({ op: "add_workspace", id: workspace, label: workspace });
  }

  if (!project) {
    operations.push({ op: "add_project", workspace, title, ...(period ? { period } : {}) });
    const result = await applyOperations(operations, errorBox);
    if (!result) return;
    els.editDialog.close();
    const newId = result.created?.find((id) => id !== workspace);
    showStatus(`Project「${title}」を追加しました。`, "ok", newId ? () => applyOperations([{ op: "delete_project", id: newId }]).then((done) => done && showStatus(`Project「${title}」の追加を取り消しました。`, "ok")) : null);
    document.querySelector(`.context-select[data-project-id="${CSS.escape(newId || "")}"][data-item-id=""]`)?.focus();
    return;
  }

  const status = document.querySelector("#projectStatus").value;
  const change = { op: "update_project", id: project.id };
  const undo = { op: "update_project", id: project.id };
  if (title !== project.title) [change.title, undo.title] = [title, project.title];
  if (status !== project.status) [change.status, undo.status] = [status, project.status];
  if (period !== (project.period || "")) [change.period, undo.period] = [period || null, project.period || null];
  if (workspace !== project.workspace) [change.workspace, undo.workspace] = [workspace, project.workspace];
  if (Object.keys(change).length === 2 && !operations.length) {
    els.editDialog.close();
    return;
  }
  const result = await applyOperations([...operations, change], errorBox);
  if (!result) return;
  els.editDialog.close();
  showStatus(`Project「${title}」を更新しました。`, "ok", () => applyOperations([undo]).then((done) => done && showStatus("更新を元に戻しました。", "ok")));
}

async function deleteProject(project) {
  const errorBox = document.querySelector("#editError");
  const full = await fetch("/api/tasks", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => data?.projects.find((entry) => entry.id === project.id))
    .catch(() => null);
  const restore = { op: "add_project", id: project.id, workspace: project.workspace, title: project.title, status: project.status };
  if (full) {
    for (const field of ["owner", "keywords", "links", "period"]) {
      if (full[field] !== null && full[field] !== undefined) restore[field] = full[field];
    }
  }
  const result = await applyOperations([{ op: "delete_project", id: project.id }], errorBox);
  if (!result) return;
  els.editDialog.close();
  showStatus(`Project「${project.title}」を削除しました。`, "ok", () => applyOperations([restore]).then((done) => done && showStatus(`Project「${project.title}」を元に戻しました。`, "ok")));
}

// Sends operations, reloads, and reports problems. Returns the API result on success, otherwise null.
async function applyOperations(operations, errorBox) {
  const report = (text) => (errorBox ? (errorBox.textContent = text) : showStatus(text, "warn"));
  const response = await postOperations(operations).catch(() => null);
  if (!response) {
    report("サーバーに接続できませんでした。");
    return null;
  }
  if (response.status === 412) {
    await loadState();
    report("ほかの場所で更新されていたため、最新の内容を読み込みました。内容を確かめて、もう一度操作してください。");
    return null;
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    report(`更新できませんでした: ${body.message || response.status}`);
    return null;
  }
  await loadState();
  return body;
}

// ------------------------------------------------------------- auto-refresh
function startAutoRefresh() {
  setInterval(checkForUpdates, REFRESH_INTERVAL_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkForUpdates();
  });
}

async function checkForUpdates() {
  if (document.hidden) return;
  if (!state) {
    // The first load failed (server down at start): keep trying until it works.
    await loadState();
    return;
  }
  if (writesInFlight > 0 || dragging) return;
  // Re-rendering would close an open select, so wait while one has focus.
  if (document.activeElement?.matches?.("select")) return;
  // Do not risk rebuilding the add form while the user is typing in it.
  if (document.querySelector("#addTitle")?.value) return;
  if (els.editDialog.open) return;
  const latest = await fetch("/api/revision", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
  if (!latest) {
    markConnectionLost({ kind: "unreachable" });
    return;
  }
  if (writesInFlight > 0) return;
  if (connectionLost) {
    await loadState();
    return;
  }
  const sameTasks = latest.revision === state.revision;
  const sameContext = (latest.contextUpdatedAt || "") === (state.context?.updatedAt || "");
  if (sameTasks && sameContext) return;
  const focus = captureFocus();
  await loadState();
  restoreFocus(focus);
}

const FOCUS_CLASSES = ["context-select", "status-toggle", "board-move"];

function captureFocus() {
  const active = document.activeElement;
  if (!active || active === document.body) return null;
  if (active.classList?.contains("project-nav-button")) {
    return { navWorkspace: active.dataset.workspace, navProject: active.dataset.project };
  }
  const className = FOCUS_CLASSES.find((name) => active.classList?.contains(name));
  if (!className) return active.id ? { id: active.id } : null;
  return {
    className,
    region: active.closest("#todayPanel, #projectRoot, #boardRoot")?.id || "",
    itemId: active.dataset.itemId ?? "",
    projectId: active.dataset.projectId
  };
}

function restoreFocus(target) {
  if (!target) return;
  if (target.navWorkspace !== undefined) {
    els.projectNavList
      .querySelector(`.project-nav-button[data-workspace="${CSS.escape(target.navWorkspace)}"][data-project="${CSS.escape(target.navProject)}"]`)
      ?.focus({ preventScroll: true });
    return;
  }
  if (target.id) {
    document.getElementById(target.id)?.focus({ preventScroll: true });
    return;
  }
  const scope = (target.region && document.getElementById(target.region)) || document;
  const projectFilter = target.projectId === undefined ? "" : `[data-project-id="${CSS.escape(target.projectId)}"]`;
  scope.querySelector(`.${target.className}[data-item-id="${CSS.escape(target.itemId)}"]${projectFilter}`)?.focus({ preventScroll: true });
}

init();
