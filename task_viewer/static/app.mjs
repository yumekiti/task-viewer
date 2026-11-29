let state = null;
let filter = "open";
let query = "";
let workspace = "all";
let projectFilter = "all";
// Items toggled in this view stay visible until the filters change, so rows do not shift under the cursor.
const recentlyToggled = new Set();
// Whether the "add to the selected context" form is open.
let addFormOpen = false;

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
  addForm: document.querySelector("#addForm")
};

async function init() {
  restoreFilters();
  bindEvents();
  await loadState();
}

function bindEvents() {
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
  try {
    const response = await fetch("/api/task-state", { cache: "no-store" });
    if (!response.ok) throw new Error("Failed to load task state");
    state = await response.json();
    if (state.source) els.sourceLabel.textContent = state.source;
    normalizeRestoredFilters();
    populateWorkspaces();
    populateProjects();
    renderAll();
  } catch (error) {
    renderLoadError(error);
  }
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
        ${renderSelectBox(item.projectId, item.id, item.title)}
      </div>
    `;
  }).join("");
  bindSelectBoxes();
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
  bindSelectBoxes();
  bindStatusToggles();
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
        <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] items-start gap-2 rounded-md transition-colors">
          <div class="min-w-0">
            <p class="text-xs font-bold text-muted">${escapeHtml(project.workspace)} / ${escapeHtml(project.id || "no-id")}</p>
            <h2 id="project-${escapeHtml(project.id)}" class="mt-0.5 break-all text-base font-bold">${escapeHtml(project.title)}</h2>
            ${project.related ? `<p class="mt-1 break-all text-xs text-muted">${renderInlineMarkdown(project.related)}</p>` : ""}
          </div>
          ${renderSelectBox(project.id, "", project.title)}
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
          ${renderStatusControl(item, item.type === "done" ? "done" : statusLabel(item))}
          <span class="min-w-0">
            <span class="block break-all font-bold leading-relaxed">${renderTitle(item, { stripDue: item.type === "open" && Boolean(item.due) })}</span>
          </span>
        </span>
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
  const label = item.type === "note" ? "note" : item.type === "open" ? "follow" : "done";
  return `
    <div>
      <div class="${stateClass} grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-2 overflow-hidden rounded-md py-1.5 transition-colors hover:bg-actionSoft/40">
        <span class="grid min-w-0 gap-2 sm:grid-cols-[96px_minmax(0,1fr)]">
          ${renderStatusControl(item, label)}
          <span class="min-w-0">
            <span class="block break-all text-sm ${item.type === "note" ? "" : "font-bold"} leading-relaxed">${renderTitle(item, { stripDue: Boolean(item.due) })}</span>
            ${item.due ? `<span class="mt-2 inline-flex ${duePillClass(item)}">${escapeHtml(formatDate(item.due))}</span>` : ""}
          </span>
        </span>
        ${renderSelectBox(project.id, item.id, item.title)}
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
  const response = await fetch("/api/context", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ selections: next, mode: contextMode(), scope: contextScope() })
  });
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
  return fetch("/api/tasks/operations", {
    method: "POST",
    headers: { "content-type": "application/json", "If-Match": `"rev-${state.revision}"` },
    body: JSON.stringify({ source: "web", operations })
  });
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
  const action = done ? "未完了に戻す" : "完了にする";
  const icon = done ? "ph-arrow-counter-clockwise" : "ph-check-circle";
  return `
    <button class="status-toggle inline-flex items-center gap-1 justify-self-start whitespace-nowrap rounded-md px-1 py-0.5 text-xs font-bold text-muted transition-colors hover:bg-actionSoft hover:text-action focus-visible:outline focus-visible:outline-2 focus-visible:outline-action disabled:opacity-50" type="button" data-item-id="${escapeHtml(item.id)}" data-done="${done}" data-title="${escapeHtml(plainText(item.title))}" aria-label="${action}: ${escapeHtml(plainText(item.title))}" title="${action}">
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
  saveFilters();
}

function shouldShow(project, item) {
  if (recentlyToggled.has(item.id)) return true;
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
