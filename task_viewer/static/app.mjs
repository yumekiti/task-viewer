let state = null;
let activeView = "tasks";
let filter = "open";
let query = "";
let workspace = "all";
let projectFilter = "all";

const PERSISTED_FILTERS_KEY = "task-viewer.filters.v1";
const FILTER_VALUES = new Set(["open", "all", "done", "notes"]);

const els = {
  views: document.querySelectorAll(".view"),
  navButtons: document.querySelectorAll(".nav-button"),
  filterButtons: document.querySelectorAll(".filter-button"),
  todayPanel: document.querySelector("#todayPanel"),
  searchInput: document.querySelector("#searchInput"),
  workspaceSelect: document.querySelector("#workspaceSelect"),
  projectSelect: document.querySelector("#projectSelect"),
  projectRoot: document.querySelector("#projectRoot"),
  markdownSource: document.querySelector("#markdownSource"),
  sourceLabel: document.querySelector("#sourceLabel")
};

async function init() {
  restoreFilters();
  bindEvents();
  setView(location.hash.replace("#", "") || "tasks");
  await loadState();
}

function bindEvents() {
  els.navButtons.forEach((button) => {
    button.addEventListener("click", () => {
      setView(button.dataset.view);
      history.replaceState(null, "", `#${button.dataset.view}`);
    });
  });

  window.addEventListener("hashchange", () => {
    setView(location.hash.replace("#", "") || "tasks");
  });

  els.filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      filter = button.dataset.filter;
      saveFilters();
      renderTasks();
    });
  });

  els.searchInput.addEventListener("input", (event) => {
    query = event.target.value;
    saveFilters();
    renderTasks();
  });

  els.workspaceSelect.addEventListener("change", (event) => {
    workspace = event.target.value;
    ensureProjectFilterMatchesWorkspace();
    populateProjects();
    saveFilters();
    renderTasks();
  });

  els.projectSelect.addEventListener("change", (event) => {
    projectFilter = event.target.value;
    saveFilters();
    renderTasks();
  });
}

async function loadState() {
  try {
    const response = await fetch("/api/task-state", { cache: "no-store" });
    if (!response.ok) throw new Error("Failed to load task state");
    state = await response.json();
    if (state.source) els.sourceLabel.textContent = state.source;
    normalizeRestoredFilters();
    populateWorkspaces();
    populateProjects();
    await renderAll();
  } catch (error) {
    renderLoadError(error);
  }
}

async function renderAll() {
  renderToday();
  renderTasks();
  await renderMarkdown();
}

function setView(view) {
  activeView = ["tasks", "markdown"].includes(view) ? view : "tasks";

  els.views.forEach((node) => {
    node.classList.toggle("hidden", node.id !== `${activeView}View`);
  });

  els.navButtons.forEach((button) => {
    const active = button.dataset.view === activeView;
    button.className = active
      ? "nav-button border-b-2 border-action px-2 py-1 text-action"
      : "nav-button border-b-2 border-transparent px-2 py-1 text-muted hover:text-action";
  });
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

function renderToday() {
  const datedItems = state.today.filter((item) => item.due);

  if (!datedItems.length) {
    els.todayPanel.innerHTML = `<div class="px-4 py-4 text-sm font-bold text-muted">日付つきOpen itemなし</div>`;
    return;
  }

  els.todayPanel.innerHTML = datedItems.map((item) => {
    return `
      <div class="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-2 overflow-hidden rounded-md border border-transparent px-2 py-2 transition-colors hover:bg-white">
        <div class="min-w-0">
          <span class="block truncate text-xs font-bold text-muted">${escapeHtml(item.workspace)} / ${escapeHtml(item.projectTitle)}</span>
          <span class="mt-0.5 block break-all text-sm leading-snug">${renderTitle(item, { stripDue: true })}</span>
          ${item.due ? `<span class="mt-2 inline-flex ${duePillClass(item)}">${escapeHtml(formatDate(item.due))} (${escapeHtml(relativeDueLabel(item.due))})</span>` : ""}
        </div>
        ${renderFocusButton(item.projectId, item.id)}
      </div>
    `;
  }).join("");
  bindFocusButtons();
}

function renderTasks() {
  updateFilterButtons();

  const visibleProjects = state.projects
    .filter((project) => workspace === "all" || project.workspace === workspace)
    .filter((project) => projectFilter === "all" || project.id === projectFilter)
    .map((project) => ({
      ...project,
      items: filterItemTree(project, project.items)
    }))
    .filter((project) => project.items.length > 0);

  if (!visibleProjects.length) {
    els.projectRoot.innerHTML = `<p class="py-6 text-center text-sm text-muted">表示する項目がありません。</p>`;
    return;
  }

  els.projectRoot.innerHTML = visibleProjects.map(renderProject).join("");
  bindFocusButtons();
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
  const projectActive = state.context.projectId === project.id;
  const actions = project.items.filter((item) => item.type !== "note");
  const notes = project.items.filter((item) => item.type === "note");

  return `
    <section class="min-w-0 border-b ${projectActive ? "border-action" : "border-line"} pb-3" aria-labelledby="project-${escapeHtml(project.id)}">
      <header class="grid gap-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] items-start gap-2 rounded-md transition-colors">
          <div class="min-w-0">
            <p class="text-xs font-bold text-muted">${escapeHtml(project.workspace)} / ${escapeHtml(project.id || "no-id")}</p>
            <h2 id="project-${escapeHtml(project.id)}" class="mt-0.5 break-all text-base font-bold">${escapeHtml(project.title)}</h2>
            ${project.related ? `<p class="mt-1 break-all text-xs text-muted">${renderInlineMarkdown(project.related)}</p>` : ""}
          </div>
          ${renderFocusButton(project.id, "")}
        </div>
      </header>
      <div class="grid gap-3 py-1">
        ${actions.length ? renderProjectSection("Tasks", actions.map((item) => renderActionItem(project, item)).join("")) : ""}
        ${notes.length ? renderProjectSection("Notes", notes.map((item) => renderProjectNote(project, item)).join("")) : ""}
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
      <div class="${lineClass} grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-2 overflow-hidden py-1.5 transition-colors hover:bg-actionSoft/40">
        <span class="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
          <span class="whitespace-nowrap text-xs font-bold text-muted">${escapeHtml(item.type === "done" ? "done" : statusLabel(item))}</span>
          <span class="min-w-0">
            <span class="block break-all font-bold leading-relaxed">${renderTitle(item, { stripDue: item.type === "open" && Boolean(item.due) })}</span>
          </span>
        </span>
        ${renderFocusButton(project.id, item.id)}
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
  const label = item.type === "note" ? "note" : item.type === "open" ? "follow" : "done";
  return `
    <div>
      <div class="${stateClass} grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-2 overflow-hidden rounded-md py-1.5 transition-colors hover:bg-actionSoft/40">
        <span class="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
          <span class="whitespace-nowrap text-xs font-bold text-muted">${escapeHtml(label)}</span>
          <span class="min-w-0">
            <span class="block break-all text-sm ${item.type === "note" ? "" : "font-bold"} leading-relaxed">${renderTitle(item, { stripDue: Boolean(item.due) })}</span>
            ${item.due ? `<span class="mt-2 inline-flex ${duePillClass(item)}">${escapeHtml(formatDate(item.due))}</span>` : ""}
          </span>
        </span>
        ${renderFocusButton(project.id, item.id)}
      </div>
      ${item.children?.length ? renderChildNodes(project, item.children) : ""}
    </div>
  `;
}

function renderProjectNote(project, item) {
  return `
    <div class="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-2 overflow-hidden rounded-md py-1.5 transition-colors hover:bg-warnSoft/60">
      <div class="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
        <span class="whitespace-nowrap text-xs font-bold text-muted">note</span>
        <span class="min-w-0">
          <span class="block break-all leading-relaxed">${renderTitle(item)}</span>
        </span>
      </div>
      ${renderFocusButton(project.id, item.id)}
    </div>
  `;
}

function renderFocusButton(projectId, itemId) {
  const activeClass = selectedContextClass(projectId, itemId, "border-action text-action", "border-transparent text-muted hover:border-line hover:text-action");
  return `
    <button class="focus-context ${activeClass} inline-flex h-8 w-8 items-center justify-center justify-self-end rounded-md border bg-white transition-colors" type="button" ${selectedContextAttributes(projectId, itemId)} data-project-id="${escapeHtml(projectId)}" data-item-id="${escapeHtml(itemId)}" aria-label="Focus this item">
      <i class="ph ph-target"></i>
    </button>
  `;
}

function isSelectedContext(projectId, itemId = "") {
  return state.context.projectId === projectId && (state.context.itemId || "") === (itemId || "");
}

function selectedContextClass(projectId, itemId, activeClass, inactiveClass = "") {
  return isSelectedContext(projectId, itemId) ? activeClass : inactiveClass;
}

function selectedContextAttributes(projectId, itemId) {
  return isSelectedContext(projectId, itemId) ? 'aria-current="true"' : "";
}

function bindFocusButtons() {
  document.querySelectorAll(".focus-context").forEach((button) => {
    if (button.dataset.bound) return;
    button.dataset.bound = "true";
    button.addEventListener("click", () => setContext(button.dataset.projectId, button.dataset.itemId));
  });
}

async function setContext(projectId, itemId = "", overrides = {}) {
  const refs = overrides.refs ?? state.context.refs ?? [];
  const previousContext = state.context;
  if (!Object.keys(overrides).length || "refs" in overrides) {
    state.context = { ...state.context, projectId, itemId };
    renderToday();
    renderTasks();
  }
  const response = await fetch("/api/context", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      projectId,
      itemId,
      mode: overrides.mode ?? contextMode(),
      scope: overrides.scope ?? contextScope(),
      refs
    })
  });
  if (!response.ok) {
    state.context = previousContext;
    renderToday();
    renderTasks();
    return;
  }
  const contextState = await response.json();
  state.context = contextState.context;
  state.current = contextState.current;
  state.refs = contextState.refs;
  state.validation = contextState.validation;
  state.summary = contextState.summary;
  state.today = contextState.today;
  renderToday();
  renderTasks();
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

function shouldShow(project, item) {
  if (filter === "open" && item.type !== "open") return false;
  if (filter === "done" && item.type !== "done") return false;
  if (filter === "notes" && item.type !== "note") return false;

  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return true;
  return [project.workspace, project.title, project.id, item.title, item.due, item.id, item.parentId]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(normalizedQuery);
}

async function renderMarkdown() {
  const response = await fetch("/api/task-markdown", { cache: "no-store" });
  els.markdownSource.textContent = response.ok ? await response.text() : "Markdown source could not be loaded.";
}

function contextMode() {
  return state.context?.mode || "focus";
}

function contextScope() {
  return state.context?.scope || "item-subtree";
}

function statusLabel(item) {
  if (item.type === "open") return item.due ? formatDate(item.due) : "open";
  if (item.type === "done") return "done";
  return "note";
}

function duePillClass(item) {
  if (!item.due) return "";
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

function renderLoadError(error) {
  els.projectRoot.innerHTML = `<p class="text-sm font-bold text-red-700">${escapeHtml(error.message)}</p>`;
  els.todayPanel.innerHTML = "";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

init();
