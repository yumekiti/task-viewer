from __future__ import annotations

import re
from datetime import datetime
from zoneinfo import ZoneInfo


def today() -> str:
    return datetime.now(ZoneInfo("Asia/Tokyo")).date().isoformat()


def parse_markdown(markdown: str) -> list[dict]:
    parsed: list[dict] = []
    workspace_name = ""
    project: dict | None = None
    pending_item_id = ""
    item_stack: list[dict] = []

    for line in markdown.splitlines():
        workspace_match = re.match(r"^###\s+(.+)$", line)
        if workspace_match:
            workspace_name = workspace_match.group(1).strip()
            continue

        project_match = re.match(r"^####\s+(.+)$", line)
        if project_match:
            project = {
                "id": "",
                "workspace": workspace_name,
                "title": project_match.group(1).strip(),
                "related": "",
                "items": [],
            }
            parsed.append(project)
            item_stack = []
            continue

        project_id_match = re.match(r"^\s*<!--\s*project:([a-z0-9-]+)\s*-->$", line)
        if project_id_match:
            if project:
                project["id"] = project_id_match.group(1)
            continue

        item_id_match = re.match(r"^\s*<!--\s*item:([a-z0-9-]+)\s*-->$", line)
        if item_id_match:
            pending_item_id = item_id_match.group(1)
            continue

        if not project:
            continue

        related_match = re.match(r"^Related:\s+(.+)$", line)
        if related_match:
            project["related"] = related_match.group(1).strip()
            continue

        checkbox_match = re.match(r"^(\s*)- \[( |x|X)\]\s+(.+)$", line)
        if checkbox_match:
            indent = len(checkbox_match.group(1))
            title = checkbox_match.group(3).strip()
            item = {
                "id": pending_item_id or slugify(f"{project['title']}-{title}"),
                "type": "done" if checkbox_match.group(2).lower() == "x" else "open",
                "title": title,
                "due": extract_due_date(title),
                "details": [],
                "children": [],
                "parentId": "",
            }
            item_stack = attach_item(project, item_stack, item, indent)
            pending_item_id = ""
            continue

        note_match = re.match(r"^(\s*)- Note:\s+(.+)$", line)
        if note_match:
            indent = len(note_match.group(1))
            parent = find_parent_frame(item_stack, indent)
            item = {
                "id": pending_item_id
                or slugify(
                    f"{project['title']}-{parent['item']['title'] if parent else 'project'}-note-{len(parent['item']['children']) + 1 if parent else len(project['items']) + 1}"
                ),
                "type": "note",
                "title": note_match.group(2).strip(),
                "due": "",
                "details": [],
                "children": [],
                "parentId": parent["item"]["id"] if parent else "",
            }
            item_stack = attach_item(project, item_stack, item, indent)
            pending_item_id = ""
            continue

        detail_match = re.match(r"^(\s*)-\s+(.+)$", line)
        if detail_match:
            indent = len(detail_match.group(1))
            parent = find_parent_frame(item_stack, indent)
            item = {
                "id": pending_item_id
                or slugify(
                    f"{project['title']}-{parent['item']['title'] if parent else 'project'}-detail-{len(parent['item']['children']) + 1 if parent else len(project['items']) + 1}"
                ),
                "type": "note",
                "title": detail_match.group(2).strip(),
                "due": "",
                "details": [],
                "children": [],
                "parentId": parent["item"]["id"] if parent else "",
            }
            item_stack = attach_item(project, item_stack, item, indent)
            pending_item_id = ""

    return [item for item in parsed if item["title"] and item["workspace"]]


def projects_from_export(data: dict) -> list[dict]:
    """Build the same project/item tree that parse_markdown returns, from a task store export."""
    action_kinds = {"task", "schedule"}
    projects: list[dict] = []
    by_project: dict[str, dict] = {}
    for project in data.get("projects", []):
        links = project.get("links") or []
        entry = {
            "id": project["id"],
            "workspace": project["workspace"],
            "title": project["title"],
            "related": ", ".join(f"[{link['title']}]({link['url']})" for link in links),
            "status": project.get("status") or "active",
            "period": project.get("period") or "",
            "items": [],
        }
        projects.append(entry)
        by_project[project["id"]] = entry

    nodes: dict[str, dict] = {}
    for item in data.get("items", []):
        if item["kind"] in action_kinds:
            item_type = "done" if item["status"] in {"done", "closed"} else "open"
        else:
            item_type = "note"
        nodes[item["id"]] = {
            "id": item["id"],
            "type": item_type,
            "kind": item["kind"],
            "status": item["status"],
            "completed": item.get("completed") or "",
            "title": item["title"],
            "due": item.get("due") or "",
            "start": item.get("start") or "",
            "updated": item.get("updated") or "",
            "recurrence": item.get("recurrence") or "",
            "priority": item.get("priority") or "normal",
            "tags": list(item.get("tags") or []),
            "details": [],
            "children": [],
            "parentId": item.get("parent") or "",
        }
    for item in data.get("items", []):
        node = nodes[item["id"]]
        parent = nodes.get(item.get("parent") or "")
        if parent is not None:
            parent["children"].append(node)
        elif item["project"] in by_project:
            by_project[item["project"]]["items"].append(node)
    return projects


def attach_item(project: dict, item_stack: list[dict], item: dict, indent: int) -> list[dict]:
    parent = find_parent_frame(item_stack, indent)
    if parent:
        item["parentId"] = parent["item"]["id"]
        parent["item"]["children"].append(item)
    else:
        project["items"].append(item)

    next_stack = [entry for entry in item_stack if entry["indent"] < indent]
    next_stack.append({"indent": indent, "item": item})
    return next_stack


def find_parent_frame(stack: list[dict], indent: int) -> dict | None:
    for entry in reversed(stack):
        if entry["indent"] < indent:
            return entry
    return None


def flatten_items(items: list[dict]) -> list[dict]:
    rows: list[dict] = []
    for item in items:
        rows.append(item)
        rows.extend(flatten_items(item.get("children", [])))
    return rows


def all_items(projects: list[dict]) -> list[dict]:
    rows = []
    for project in projects:
        rows.extend({"project": project, "item": item} for item in flatten_items(project["items"]))
    return rows


def find_project(projects: list[dict], project_id: str) -> dict | None:
    return next((project for project in projects if project["id"] == project_id), None)


def find_item_by_id(items: list[dict], item_id: str) -> dict | None:
    if not item_id:
        return None
    for item in items:
        if item["id"] == item_id:
            return item
        child = find_item_by_id(item.get("children", []), item_id)
        if child:
            return child
    return None


def get_item_path(items: list[dict], item_id: str, trail: list[dict] | None = None) -> list[dict]:
    trail = trail or []
    for item in items:
        next_trail = [*trail, item]
        if item["id"] == item_id:
            return next_trail
        child_trail = get_item_path(item.get("children", []), item_id, next_trail)
        if child_trail:
            return child_trail
    return []


def get_context(projects: list[dict], context: dict) -> dict:
    project = find_project(projects, context.get("projectId", ""))
    if not project:
        return {"project": None, "item": None, "path": []}
    item = find_item_by_id(project["items"], context.get("itemId", ""))
    return {
        "project": project,
        "item": item,
        "path": get_item_path(project["items"], item["id"]) if item else [],
    }


def summarize_projects(projects: list[dict]) -> dict:
    rows = [row["item"] for row in all_items(projects)]
    today_value = today()
    return {
        "projects": len(projects),
        "workspaces": len({project["workspace"] for project in projects}),
        "open": len([item for item in rows if item["type"] == "open"]),
        "done": len([item for item in rows if item["type"] == "done"]),
        "notes": len([item for item in rows if item["type"] == "note"]),
        "overdue": len([item for item in rows if item["type"] == "open" and item["due"] and item["due"] < today_value]),
    }


def today_queue(projects: list[dict], limit: int = 8) -> list[dict]:
    rows = [row for row in all_items(projects) if row["item"]["type"] == "open" and row["item"]["due"]]
    return sorted(rows, key=lambda row: row["item"]["due"])[:limit]


def search_tasks(projects: list[dict], query: str, limit: int = 20) -> list[dict]:
    tokens = meaningful_tokens(query)
    if not tokens:
        return []
    rows = []
    for row in all_items(projects):
        project = row["project"]
        item = row["item"]
        haystack = normalize_search_text(
            " ".join(
                str(value)
                for value in [project["workspace"], project["title"], project["id"], project["related"], item["title"], item["id"], item["parentId"]]
                if value
            )
        )
        if any(token in haystack for token in tokens):
            rows.append(row)
    return rows[:limit]


def compact_project(project: dict) -> dict:
    flat = flatten_items(project["items"])
    return {
        "id": project["id"],
        "workspace": project["workspace"],
        "title": strip_markdown(project["title"]),
        "related": strip_markdown(project["related"]),
        "open": len([item for item in flat if item["type"] == "open"]),
        "done": len([item for item in flat if item["type"] == "done"]),
        "notes": len([item for item in flat if item["type"] == "note"]),
    }


def compact_item(project: dict, item: dict) -> dict:
    return {
        "id": item["id"],
        "projectId": project["id"],
        "workspace": project["workspace"],
        "projectTitle": strip_markdown(project["title"]),
        "type": item["type"],
        "kind": item.get("kind", ""),
        "status": item.get("status", ""),
        "title": strip_markdown(item["title"]),
        "due": item["due"],
        "start": item.get("start", ""),
        "priority": item.get("priority", "normal"),
        "tags": item.get("tags", []),
        "recurrence": item.get("recurrence", ""),
        "parentId": item["parentId"],
        "children": [compact_item(project, child) for child in item.get("children", [])],
    }


def build_current_context(projects: list[dict], context: dict) -> dict:
    current = get_context(projects, context)
    project = current["project"]
    item = current["item"]
    if not project:
        return {"project": None, "item": None, "path": []}
    return {
        "project": compact_project(project),
        "item": compact_item(project, item) if item else None,
        "path": [
            {
                "id": row["id"],
                "type": row["type"],
                "status": row.get("status", ""),
                "title": strip_markdown(row["title"]),
                "due": row["due"],
                "start": row.get("start", ""),
                "priority": row.get("priority", "normal"),
                "tags": row.get("tags", []),
            }
            for row in current["path"]
        ],
    }


def strip_markdown(value: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", str(value or ""))
    text = re.sub(r"https?://\S+", lambda match: match.group(0).rstrip("),."), text)
    return text.strip()


def meaningful_tokens(text: str) -> list[str]:
    return [token for token in tokenize(text) if len(token) >= 2 and token not in {"こと", "もの", "これ", "それ", "して", "する"}]


def tokenize(text: str) -> list[str]:
    return [token for token in re.split(r"[\s/、。・,._-]+", normalize_search_text(text)) if token]


def normalize_search_text(text: str) -> str:
    return str(text or "").lower()


def extract_due_date(text: str) -> str:
    full = re.search(r"(20\d{2})[/-](\d{1,2})[/-](\d{1,2})", text)
    if full:
        return f"{full.group(1)}-{full.group(2).zfill(2)}-{full.group(3).zfill(2)}"
    short = re.search(r"(\d{1,2})[/-](\d{1,2})", text)
    if short:
        return f"2026-{short.group(1).zfill(2)}-{short.group(2).zfill(2)}"
    return ""


def slugify(value: str) -> str:
    return re.sub(r"^-+|-+$", "", re.sub(r"[^\w]+", "-", value.lower()))
