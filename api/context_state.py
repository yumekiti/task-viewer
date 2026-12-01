from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from .model import build_current_context, compact_item, summarize_projects, today_queue

DEFAULT_MODE = "focus"
DEFAULT_SCOPE = "item-subtree"
DEFAULT_SOURCE = "task-viewer"
CONTEXT_VERSION = 2
MAX_SELECTIONS = 20

ALLOWED_MODES = {"focus", "review", "append", "plan", "handoff"}
ALLOWED_SCOPES = {"project", "item", "item-subtree"}


def now_iso() -> str:
    return datetime.now(ZoneInfo("Asia/Tokyo")).isoformat()


def read_context_file(context_file: Path) -> dict:
    try:
        raw_context = json.loads(context_file.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        raw_context = {}
    return normalize_context(raw_context)


def normalize_context(raw_context: dict) -> dict:
    mode = str(raw_context.get("mode", DEFAULT_MODE)).strip() or DEFAULT_MODE
    scope = str(raw_context.get("scope", DEFAULT_SCOPE)).strip() or DEFAULT_SCOPE
    if mode not in ALLOWED_MODES:
        mode = DEFAULT_MODE
    if scope not in ALLOWED_SCOPES:
        scope = DEFAULT_SCOPE

    raw_selections = raw_context.get("selections")
    if raw_selections is None:
        # Version 1 had one primary selection (projectId/itemId) plus reference pins (refs).
        raw_selections = []
        if raw_context.get("projectId"):
            raw_selections.append({"projectId": raw_context.get("projectId"), "itemId": raw_context.get("itemId", "")})
        if isinstance(raw_context.get("refs"), list):
            raw_selections.extend(raw_context["refs"])

    return {
        "version": CONTEXT_VERSION,
        "selections": normalize_selections(raw_selections),
        "mode": mode,
        "scope": scope,
        "updatedAt": str(raw_context.get("updatedAt", "")).strip(),
        "source": str(raw_context.get("source", DEFAULT_SOURCE)).strip() or DEFAULT_SOURCE,
    }


def normalize_selections(raw_selections: object) -> list[dict]:
    if not isinstance(raw_selections, list):
        return []

    selections: list[dict] = []
    seen = set()
    for raw in raw_selections:
        if not isinstance(raw, dict):
            continue
        selection = {
            "projectId": str(raw.get("projectId", "")).strip(),
            "itemId": str(raw.get("itemId", "") or "").strip(),
        }
        key = (selection["projectId"], selection["itemId"])
        if not selection["projectId"] or key in seen:
            continue
        seen.add(key)
        selections.append(selection)
    return selections[:MAX_SELECTIONS]


def write_context_file(context_file: Path, context: dict) -> dict:
    normalized = normalize_context(context)
    normalized["updatedAt"] = now_iso()
    context_file.parent.mkdir(parents=True, exist_ok=True)
    context_file.write_text(json.dumps(normalized, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return normalized


def append_context_history(history_file: Path, previous: dict, current: dict) -> None:
    entry = {
        "version": CONTEXT_VERSION,
        "changedAt": current.get("updatedAt") or now_iso(),
        "source": current.get("source", DEFAULT_SOURCE),
        "previous": summarize_context_pointer(previous),
        "current": summarize_context_pointer(current),
    }
    history_file.parent.mkdir(parents=True, exist_ok=True)
    with history_file.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(entry, ensure_ascii=False) + "\n")


def summarize_context_pointer(context: dict) -> dict:
    normalized = normalize_context(context)
    return {
        "selections": normalized["selections"],
        "mode": normalized["mode"],
        "scope": normalized["scope"],
    }


def read_context_state(projects: list[dict], context_file: Path, root: Path, *, source: str, today_limit: int = 5) -> dict:
    """Combine the task tree (from the task store) with the selected context file."""
    context = read_context_file(context_file)
    state = {
        "source": source,
        "contextFile": relative_path(context_file, root),
        "context": context,
        "summary": summarize_projects(projects),
        "selections": [build_selection(projects, selection) for selection in context["selections"]],
        "today": [compact_item(row["project"], row["item"]) for row in today_queue(projects, today_limit)],
    }
    state["validation"] = validate_context_state(state)
    state["addTarget"] = resolve_add_target(context, state["selections"])
    return state


def resolve_add_target(context: dict, selections: list[dict]) -> dict:
    """Where "add to the selected context" puts a new item (docs/spec/current-context.md).

    The single place for this rule: the CLI (`--in-context`) and the viewer both use it.
    Never guesses: no selection, several selections, or a missing target is refused.
    """
    if not selections:
        return {"ok": False, "reason": "none", "message": "nothing is selected"}
    if len(selections) > 1:
        return {"ok": False, "reason": "ambiguous", "message": f"{len(selections)} items are selected; select exactly one"}
    selection = selections[0]
    if selection["missing"]:
        return {"ok": False, "reason": "missing", "message": "the selected Project/Item no longer exists"}
    project = selection["current"]["project"]
    item = selection["current"].get("item")
    as_child = bool(item) and context["scope"] in {"item", "item-subtree"}
    return {
        "ok": True,
        "projectId": project["id"],
        "parentId": item["id"] if as_child else None,
        "projectTitle": project["title"],
        "parentTitle": item["title"] if as_child else None,
    }


def build_selection(projects: list[dict], selection: dict) -> dict:
    current = build_current_context(projects, selection)
    return {
        "projectId": selection["projectId"],
        "itemId": selection["itemId"],
        "current": current,
        "missing": current.get("project") is None or bool(selection["itemId"]) and current.get("item") is None,
    }


def validate_context_state(state: dict) -> list[dict]:
    warnings = []
    for selection in state["selections"]:
        current = selection["current"]
        if not current.get("project"):
            warnings.append({"code": "missing-project", "message": f"Selected project is not found: {selection['projectId']}"})
            continue
        if selection["itemId"] and not current.get("item"):
            warnings.append({"code": "missing-item", "message": f"Selected item is not found: {selection['itemId']}"})
            continue
        item = current.get("item")
        if item and item.get("type") == "done":
            open_children = [child for child in flatten_items(item.get("children", [])) if child.get("type") == "open"]
            if open_children:
                warnings.append(
                    {
                        "code": "done-item-open-children",
                        "message": f"Selected item {item['id']} is done but has {len(open_children)} open child item(s).",
                    }
                )
    return warnings


def flatten_items(items: list[dict]) -> list[dict]:
    rows = []
    for item in items:
        rows.append(item)
        rows.extend(flatten_items(item.get("children", [])))
    return rows


def item_label(item: dict) -> str:
    """open / done / note, or the named status (doing, waiting, blocked, ...) when it says more."""
    status = item.get("status") or ""
    if item.get("type") != "note" and status and status not in {"open", "done"}:
        return status
    return item.get("type", "")


def selection_heading(selection: dict) -> str:
    current = selection["current"]
    project = current.get("project")
    item = current.get("item")
    if not project:
        return f"missing: {selection['projectId']} / {selection['itemId'] or '-'}"
    if selection["itemId"] and not item:
        return f"{project['workspace']} / {project['title']} > missing item {selection['itemId']}"
    if item:
        return f"{project['workspace']} / {project['title']} ({project['id']}) > [{item_label(item)}] {display_title(item)} ({item['id']})"
    return f"{project['workspace']} / {project['title']} ({project['id']}) > project scope"


def format_context_state(state: dict) -> str:
    lines = [
        f"Source: {state['source']}",
        f"Context file: {state['contextFile']}",
        f"Mode: {state['context']['mode']}",
        f"Scope: {state['context']['scope']}",
    ]
    updated_at = state["context"].get("updatedAt")
    if updated_at:
        lines.append(f"Updated: {updated_at}")

    lines.append("")
    if not state["selections"]:
        lines.append("Selected: none")
    else:
        lines.append(f"Selected ({len(state['selections'])}):")
        for selection in state["selections"]:
            lines.append(f"- {selection_heading(selection)}")
            current = selection["current"]
            item = current.get("item")
            if item and current.get("path") and len(current["path"]) > 1:
                lines.append("  Path: " + " > ".join(f"[{item_label(row)}] {display_title(row)}" for row in current["path"]))
            if item and item.get("children"):
                for child in item["children"][:8]:
                    lines.append(f"  - [{item_label(child)}] {display_title(child)}")

    if state.get("validation"):
        lines.append("")
        lines.append("Warnings:")
        for warning in state["validation"]:
            lines.append(f"- {warning['message']}")

    if state.get("today"):
        lines.append("")
        lines.append("Today queue:")
        for row in state["today"]:
            due = f" {row['due']}" if row.get("due") else ""
            lines.append(f"- {row['workspace']} / {row['projectTitle']}: {display_title(row, strip_due=True)}{due}")

    return "\n".join(lines)


def format_prompt(state: dict) -> str:
    lines = [
        "Current task context:",
        f"- Mode: {state['context']['mode']}",
        f"- Scope: {state['context']['scope']}",
        f"- Source: {state['source']}",
    ]
    if not state["selections"]:
        lines.append("- Selected: none")
    for index, selection in enumerate(state["selections"], start=1):
        lines.append(f"- Selected {index}: {selection_heading(selection)}")
        current = selection["current"]
        item = current.get("item")
        if item and current.get("path") and len(current["path"]) > 1:
            lines.append("  - Path: " + " > ".join(f"[{item_label(row)}] {display_title(row)}" for row in current["path"]))
        if item and item.get("children"):
            child_rows = [f"[{item_label(child)}] {display_title(child)}" for child in item["children"][:8]]
            lines.append("  - Children: " + "; ".join(child_rows))

    if state.get("validation"):
        lines.append("- Warnings: " + "; ".join(warning["message"] for warning in state["validation"]))

    return "\n".join(lines)


def format_context_markdown(state: dict) -> str:
    lines = [
        "# Current Task Context",
        "",
        f"- Source: `{state['source']}`",
        f"- Context file: `{state['contextFile']}`",
        f"- Mode: `{state['context']['mode']}`",
        f"- Scope: `{state['context']['scope']}`",
    ]
    if state["context"].get("updatedAt"):
        lines.append(f"- Updated: `{state['context']['updatedAt']}`")

    lines.extend(["", f"## Selected ({len(state['selections'])})"])
    if not state["selections"]:
        lines.append("Nothing is selected.")
    for selection in state["selections"]:
        current = selection["current"]
        project = current.get("project")
        item = current.get("item")
        lines.append("")
        if not project:
            lines.append(f"### Missing: `{selection['projectId']}` / `{selection['itemId'] or '-'}`")
            continue
        if item:
            lines.append(f"### `{item_label(item)}` {display_title(item)}")
            lines.append(f"- Project: `{project['workspace']}` / **{project['title']}** (`{project['id']}`)")
            lines.append(f"- Item: `{item['id']}`")
        elif selection["itemId"]:
            lines.append(f"### Missing item `{selection['itemId']}`")
            lines.append(f"- Project: `{project['workspace']}` / **{project['title']}** (`{project['id']}`)")
            continue
        else:
            lines.append(f"### {project['title']} (project scope)")
            lines.append(f"- Project: `{project['workspace']}` / **{project['title']}** (`{project['id']}`)")
        if item and current.get("path") and len(current["path"]) > 1:
            lines.append("- Path: " + " > ".join(f"`{item_label(row)}` {display_title(row)}" for row in current["path"]))
        if item and item.get("children"):
            lines.append("- Children:")
            for child in item["children"]:
                lines.append(f"  - `{item_label(child)}` {display_title(child)}")

    if state.get("validation"):
        lines.extend(["", "## Validation Warnings"])
        for warning in state["validation"]:
            lines.append(f"- `{warning['code']}` {warning['message']}")

    if state.get("today"):
        lines.extend(["", "## Today Queue"])
        for row in state["today"]:
            due = f" `{row['due']}`" if row.get("due") else ""
            lines.append(f"- `{row['workspace']}` / **{row['projectTitle']}**: {display_title(row, strip_due=True)}{due}")

    return "\n".join(lines).rstrip() + "\n"


def write_context_markdown(markdown_file: Path, state: dict) -> None:
    markdown_file.parent.mkdir(parents=True, exist_ok=True)
    markdown_file.write_text(format_context_markdown(state), encoding="utf-8")


def display_title(item: dict, strip_due: bool = False) -> str:
    return bare_title(item, strip_due) + item_extras(item)


def item_extras(item: dict) -> str:
    """Priority (when not normal), start date and labels, so an AI session weighs work as the viewer shows it."""
    parts = []
    if item.get("priority") and item["priority"] != "normal":
        parts.append(f"priority: {item['priority']}")
    if item.get("start"):
        parts.append(f"start: {item['start']}")
    if item.get("tags"):
        parts.append("labels: " + ", ".join(item["tags"]))
    if item.get("recurrence"):
        parts.append(f"repeats: {item['recurrence']}")
    return f" ({'; '.join(parts)})" if parts else ""


def bare_title(item: dict, strip_due: bool = False) -> str:
    title = str(item.get("title", "")).strip()
    due = str(item.get("due", "")).strip()
    if not strip_due or not due:
        return title

    compact_due = due.replace("-", "/")
    title = re.sub(rf"^{re.escape(compact_due)}\s*", "", title)
    title = re.sub(rf"^{re.escape(due)}\s*", "", title)
    return title.strip() or str(item.get("title", "")).strip()


def relative_path(path: Path, root: Path) -> str:
    try:
        return str(path.relative_to(root))
    except ValueError:
        return str(path)
