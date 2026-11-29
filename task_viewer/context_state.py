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
CONTEXT_VERSION = 1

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

    return {
        "version": CONTEXT_VERSION,
        "projectId": str(raw_context.get("projectId", "")).strip(),
        "itemId": str(raw_context.get("itemId", "")).strip(),
        "mode": mode,
        "scope": scope,
        "refs": normalize_refs(raw_context.get("refs", [])),
        "updatedAt": str(raw_context.get("updatedAt", "")).strip(),
        "source": str(raw_context.get("source", DEFAULT_SOURCE)).strip() or DEFAULT_SOURCE,
    }


def normalize_refs(raw_refs: object) -> list[dict]:
    if not isinstance(raw_refs, list):
        return []

    refs: list[dict] = []
    seen = set()
    for raw_ref in raw_refs:
        if not isinstance(raw_ref, dict):
            continue
        ref = {
            "projectId": str(raw_ref.get("projectId", "")).strip(),
            "itemId": str(raw_ref.get("itemId", "")).strip(),
        }
        key = (ref["projectId"], ref["itemId"])
        if not ref["projectId"] or key in seen:
            continue
        seen.add(key)
        refs.append(ref)
    return refs[:12]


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
        "projectId": normalized["projectId"],
        "itemId": normalized["itemId"],
        "mode": normalized["mode"],
        "scope": normalized["scope"],
        "refs": normalized["refs"],
    }


def read_context_state(projects: list[dict], context_file: Path, root: Path, *, source: str, today_limit: int = 5) -> dict:
    """Combine the task tree (from the task store) with the selected context file."""
    context = read_context_file(context_file)
    current = build_current_context(projects, context)
    state = {
        "source": source,
        "contextFile": relative_path(context_file, root),
        "context": context,
        "summary": summarize_projects(projects),
        "current": current,
        "refs": build_reference_contexts(projects, context),
        "today": [compact_item(row["project"], row["item"]) for row in today_queue(projects, today_limit)],
    }
    state["validation"] = validate_context_state(state)
    return state


def build_reference_contexts(projects: list[dict], context: dict) -> list[dict]:
    references = []
    for ref in context.get("refs", []):
        ref_context = build_current_context(projects, ref)
        references.append(
            {
                "projectId": ref.get("projectId", ""),
                "itemId": ref.get("itemId", ""),
                "current": ref_context,
                "missing": ref_context.get("project") is None or bool(ref.get("itemId")) and ref_context.get("item") is None,
            }
        )
    return references


def validate_context_state(state: dict) -> list[dict]:
    warnings = []
    context = state["context"]
    current = state["current"]
    project_id = context.get("projectId", "")
    item_id = context.get("itemId", "")

    if project_id and not current.get("project"):
        warnings.append({"code": "missing-project", "message": f"Selected project is not found: {project_id}"})
    if project_id and item_id and current.get("project") and not current.get("item"):
        warnings.append({"code": "missing-item", "message": f"Selected item is not found: {item_id}"})

    item = current.get("item")
    if item and item.get("type") == "done":
        open_children = [child for child in flatten_items(item.get("children", [])) if child.get("type") == "open"]
        if open_children:
            warnings.append(
                {
                    "code": "done-item-open-children",
                    "message": f"Selected item is done but has {len(open_children)} open child item(s).",
                }
            )

    for ref in state.get("refs", []):
        if ref.get("missing"):
            warnings.append(
                {
                    "code": "missing-ref",
                    "message": f"Reference pin is not found: {ref.get('projectId', '')} / {ref.get('itemId', '')}",
                }
            )

    return warnings


def flatten_items(items: list[dict]) -> list[dict]:
    rows = []
    for item in items:
        rows.append(item)
        rows.extend(flatten_items(item.get("children", [])))
    return rows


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

    current = state["current"]
    project = current.get("project")
    item = current.get("item")
    if not project:
        lines.append("")
        lines.append("Current context: not selected")
    else:
        lines.append("")
        lines.append(f"Project: {project['workspace']} / {project['title']} ({project['id']})")
        if item:
            lines.append(f"Item: [{item['type']}] {display_title(item)} ({item['id']})")
            if current.get("path"):
                lines.append("Path:")
                for row in current["path"]:
                    lines.append(f"- [{row['type']}] {display_title(row)}")
            if item.get("children"):
                lines.append("Children:")
                for child in item["children"][:8]:
                    lines.append(f"- [{child['type']}] {display_title(child)}")
        else:
            lines.append("Item: project scope")

    if state.get("refs"):
        lines.append("")
        lines.append("Reference pins:")
        for ref in state["refs"]:
            ref_project = ref["current"].get("project")
            ref_item = ref["current"].get("item")
            if not ref_project:
                lines.append(f"- missing: {ref['projectId']} / {ref['itemId']}")
            elif ref_item:
                lines.append(f"- {ref_project['workspace']} / {ref_project['title']}: [{ref_item['type']}] {display_title(ref_item)}")
            else:
                lines.append(f"- {ref_project['workspace']} / {ref_project['title']}: project scope")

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
    current = state["current"]
    project = current.get("project")
    item = current.get("item")
    lines = [
        "Current task context:",
        f"- Mode: {state['context']['mode']}",
        f"- Scope: {state['context']['scope']}",
        f"- Source: {state['source']}",
    ]

    if not project:
        lines.append("- Selected: none")
    else:
        lines.append(f"- Project: {project['workspace']} / {project['title']} ({project['id']})")
        if item:
            lines.append(f"- Item: [{item['type']}] {display_title(item)} ({item['id']})")
        else:
            lines.append("- Item: project scope")

    if current.get("path"):
        lines.append("- Path: " + " > ".join(f"[{row['type']}] {display_title(row)}" for row in current["path"]))

    if item and item.get("children"):
        child_rows = [f"[{child['type']}] {display_title(child)}" for child in item["children"][:8]]
        lines.append("- Children: " + "; ".join(child_rows))

    if state.get("refs"):
        ref_rows = []
        for ref in state["refs"][:6]:
            ref_project = ref["current"].get("project")
            ref_item = ref["current"].get("item")
            if ref_project and ref_item:
                ref_rows.append(f"{ref_project['title']} > [{ref_item['type']}] {display_title(ref_item)}")
            elif ref_project:
                ref_rows.append(f"{ref_project['title']} > project scope")
        if ref_rows:
            lines.append("- Reference pins: " + "; ".join(ref_rows))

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

    lines.extend(["", "## Selected"])
    current = state["current"]
    project = current.get("project")
    item = current.get("item")
    if not project:
        lines.append("No project selected.")
    else:
        lines.append(f"- Project: `{project['workspace']}` / **{project['title']}** (`{project['id']}`)")
        if item:
            lines.append(f"- Item: `{item['type']}` **{display_title(item)}** (`{item['id']}`)")
        else:
            lines.append("- Item: project scope")

    if current.get("path"):
        lines.extend(["", "## Path"])
        for row in current["path"]:
            lines.append(f"- `{row['type']}` {display_title(row)}")

    if item and item.get("children"):
        lines.extend(["", "## Children"])
        for child in item["children"]:
            lines.append(f"- `{child['type']}` {display_title(child)}")

    if state.get("refs"):
        lines.extend(["", "## Reference Pins"])
        for ref in state["refs"]:
            ref_project = ref["current"].get("project")
            ref_item = ref["current"].get("item")
            if not ref_project:
                lines.append(f"- Missing: `{ref['projectId']}` / `{ref['itemId']}`")
            elif ref_item:
                lines.append(f"- `{ref_project['workspace']}` / **{ref_project['title']}**: `{ref_item['type']}` {display_title(ref_item)}")
            else:
                lines.append(f"- `{ref_project['workspace']}` / **{ref_project['title']}**: project scope")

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
