"""One-time import from the Markdown task files into the SQLite task store.

Spec: docs/spec/task-store.md ("Migration from Markdown"). The structure comes from
the current parser (what the viewer shows today); `.meta.md` only fills in status,
dates, ownership, and keywords. The snapshot is sent to the running server, which
loads it into an empty database, so this script never opens the database itself.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from .model import parse_markdown, projects_from_export, strip_markdown
from .paths import CONTEXT_FILE, TASK_FILE
from .store import (
    ACTION_KINDS,
    ACTION_STATUSES,
    FINISHED_STATUSES,
    ID_PATTERN,
    PRIORITIES,
    PROJECT_STATUSES,
    REFERENCE_KINDS,
    REFERENCE_STATUSES,
    SCHEMA_VERSION,
    slug_ascii,
)
from .tasks import EXIT_OK, EXIT_VALIDATION, ApiClient, CliError

LINK_PATTERN = re.compile(r"\[([^\]]+)\]\(([^)]+)\)")
ONLY_LINK_PATTERN = re.compile(r"^\[[^\]]+\]\([^)]+\)$")
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
EMPTY_VALUES = {"", "unknown", "none", "-"}


# ------------------------------------------------------------------ meta tables


def parse_meta_tables(text: str) -> dict[str, list[dict]]:
    """Return the first Markdown table under each `## Heading`, as a list of row dicts."""
    tables: dict[str, list[dict]] = {}
    section: str | None = None
    header: list[str] | None = None
    for line in text.splitlines():
        heading = re.match(r"^##\s+(.+)$", line)
        if heading:
            section, header = heading.group(1).strip(), None
            continue
        if not line.startswith("|"):
            header = None  # a table ends at the first non-table line
            continue
        if section is None:
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if header is None:
            if section in tables:
                continue  # only the first table in each section
            header = cells
            tables[section] = []
        elif not all(re.match(r"^:?-+:?$", cell) for cell in cells):
            tables[section].append(dict(zip(header, cells)))
    return tables


def clean(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return None if value.lower() in EMPTY_VALUES else value


def clean_date(value: str | None) -> str | None:
    value = clean(value)
    return value if value and DATE_PATTERN.match(value) else None


def split_list(value: str | None) -> list[str]:
    value = clean(value)
    return [part.strip() for part in value.split(",") if part.strip()] if value else []


# --------------------------------------------------------------------- snapshot


class IdAllocator:
    def __init__(self):
        self.taken: set[str] = set()

    def claim(self, candidate: str, fallback_base: str) -> str:
        if candidate and ID_PATTERN.match(candidate) and candidate not in self.taken:
            self.taken.add(candidate)
            return candidate
        base = fallback_base if ID_PATTERN.match(fallback_base) else (slug_ascii(fallback_base) or "item")
        new_id = base
        counter = 2
        while new_id in self.taken:
            new_id = f"{base}-{counter}"
            counter += 1
        self.taken.add(new_id)
        return new_id


def build_snapshot(markdown: str, meta_text: str, period: str) -> tuple[dict, dict]:
    parsed = parse_markdown(markdown)
    meta = parse_meta_tables(meta_text) if meta_text else {}
    workspace_meta = {row.get("id"): row for row in meta.get("Workspaces", [])}
    project_meta = {row.get("id"): row for row in meta.get("Projects", [])}
    action_meta = {row.get("id"): row for row in meta.get("Action Required Items", [])}
    reference_meta = {row.get("id"): row for row in meta.get("Reference Items", [])}

    ids = IdAllocator()
    report: dict = {"remapped": [], "metaDue": [], "droppedRelated": []}
    workspaces: list[dict] = []
    workspace_ids: dict[str, str] = {}
    projects: list[dict] = []
    items: list[dict] = []

    for project in parsed:
        name = project["workspace"]
        if name not in workspace_ids:
            workspace_id = ids.claim(name, slug_ascii(name) or "workspace")
            workspace_ids[name] = workspace_id
            row = workspace_meta.get(name, {})
            workspaces.append({"id": workspace_id, "label": clean(row.get("label")) or name, "note": clean(row.get("note"))})
            if workspace_id != name:
                report["remapped"].append({"type": "workspace", "from": name, "to": workspace_id})

        project_id = ids.claim(project["id"], slug_ascii(project["title"]) or "project")
        if project_id != project["id"]:
            report["remapped"].append({"type": "project", "from": project["id"], "to": project_id, "title": project["title"]})
        row = project_meta.get(project["id"], {})
        status = clean(row.get("status"))
        links = [{"title": title, "url": url} for title, url in LINK_PATTERN.findall(project["related"])]
        if project["related"] and not links:
            report["droppedRelated"].append({"project": project_id, "related": project["related"]})
        projects.append(
            {
                "id": project_id,
                "workspace": workspace_ids[name],
                "title": project["title"],
                "status": status if status in PROJECT_STATUSES else "active",
                "owner": clean(row.get("owner")),
                "created": clean_date(row.get("created")),
                "updated": clean_date(row.get("updated")),
                "closed": clean_date(row.get("closed")),
                "keywords": split_list(row.get("routing keywords")),
                "links": links,
                "period": period,
            }
        )

        def visit(node: dict, parent_id: str | None) -> None:
            is_action = node["type"] in {"open", "done"}
            item_id = ids.claim(node["id"], f"{parent_id or project_id}-{'task' if is_action else 'note'}")
            if item_id != node["id"]:
                report["remapped"].append({"type": "item", "from": node["id"], "to": item_id, "title": node["title"]})
            items.append(build_item(node, item_id, project_id, parent_id, action_meta, reference_meta, report))
            for child in node["children"]:
                visit(child, item_id)

        for node in project["items"]:
            visit(node, None)

    snapshot = {"schemaVersion": SCHEMA_VERSION, "workspaces": workspaces, "projects": projects, "items": items}
    return snapshot, report


def build_item(node, item_id, project_id, parent_id, action_meta, reference_meta, report) -> dict:
    is_action = node["type"] in {"open", "done"}
    row = (action_meta.get(node["id"]) or reference_meta.get(node["id"]) or {}) if node["id"] else {}
    meta_kind = clean(row.get("kind"))
    meta_status = clean(row.get("status"))

    if is_action:
        kind = meta_kind if meta_kind in ACTION_KINDS else "task"
        if node["type"] == "done":
            status = meta_status if meta_status in FINISHED_STATUSES else "done"
        else:
            status = meta_status if meta_status in ACTION_STATUSES - FINISHED_STATUSES else "open"
        due = node["due"] or None
        if not due and clean_date(row.get("due")):
            due = clean_date(row.get("due"))
            report["metaDue"].append({"id": item_id, "due": due, "title": node["title"]})
        completed = clean_date(row.get("completed")) if status in FINISHED_STATUSES else None
    else:
        if meta_kind in REFERENCE_KINDS:
            kind = meta_kind
        else:
            kind = "link" if ONLY_LINK_PATTERN.match(node["title"]) else "note"
        status = meta_status if meta_status in REFERENCE_STATUSES else "context"
        due = None
        completed = None

    priority = clean(row.get("priority"))
    return {
        "id": item_id,
        "project": project_id,
        "parent": parent_id,
        "kind": kind,
        "status": status,
        "title": node["title"],
        "priority": priority if priority in PRIORITIES else "normal",
        "owner": clean(row.get("owner")),
        "assignee": clean(row.get("assignee")),
        "created": clean_date(row.get("created")),
        "updated": clean_date(row.get("updated")),
        "start": clean_date(row.get("start")) if is_action else None,
        "due": due,
        "completed": completed,
        "recurrence": clean(row.get("recurrence")) if is_action else None,
        "blockedBy": clean(row.get("blocked_by")) if is_action and status not in FINISHED_STATUSES else None,
        "source": "import",
        "tags": split_list(row.get("tags")),
    }


# ----------------------------------------------------------------------- parity


def compare_structure(original: list[dict], snapshot: dict, workspace_ids: dict[str, str] | None = None) -> list[str]:
    """Differences between what the viewer shows today and what the snapshot would show.

    A due date that came from `.meta.md` (the title had none) is expected and not a difference.
    """
    rebuilt = projects_from_export(snapshot)
    differences: list[str] = []
    workspace_by_name = workspace_ids or {}
    if len(original) != len(rebuilt):
        return [f"project count {len(original)} != {len(rebuilt)}"]
    for before, after in zip(original, rebuilt):
        label = before["title"]
        if workspace_by_name.get(before["workspace"], before["workspace"]) != after["workspace"]:
            differences.append(f"{label}: workspace {before['workspace']} != {after['workspace']}")
        if before["title"] != after["title"]:
            differences.append(f"{label}: title differs")
        if strip_markdown(before["related"]) != strip_markdown(after["related"]):
            differences.append(f"{label}: related differs")
        differences.extend(compare_items(label, before["items"], after["items"]))
    return differences


def compare_items(path: str, before: list[dict], after: list[dict]) -> list[str]:
    if len(before) != len(after):
        return [f"{path}: child count {len(before)} != {len(after)}"]
    differences = []
    for old, new in zip(before, after):
        where = f"{path} > {old['title'][:40]}"
        if old["type"] != new["type"]:
            differences.append(f"{where}: type {old['type']} != {new['type']}")
        if old["title"] != new["title"]:
            differences.append(f"{where}: title differs")
        if old["due"] and old["due"] != new["due"]:
            differences.append(f"{where}: due {old['due']} != {new['due']}")
        differences.extend(compare_items(where, old["children"], new["children"]))
    return differences


def snapshot_counts(snapshot: dict) -> dict:
    rows = projects_from_export(snapshot)
    flat: list[dict] = []

    def walk(nodes):
        for node in nodes:
            flat.append(node)
            walk(node["children"])

    for project in rows:
        walk(project["items"])
    return {
        "workspaces": len(snapshot["workspaces"]),
        "projects": len(snapshot["projects"]),
        "open": sum(1 for node in flat if node["type"] == "open"),
        "done": sum(1 for node in flat if node["type"] == "done"),
        "notes": sum(1 for node in flat if node["type"] == "note"),
    }


def remap_context(report: dict, context: dict) -> dict | None:
    """The selected context with renamed IDs replaced, or None when nothing points to a renamed ID."""
    remapped = {entry["from"]: entry["to"] for entry in report["remapped"]}

    def mapped(value: str) -> str:
        return remapped.get(value, value) if value else value

    refs = [
        {"projectId": mapped(ref.get("projectId", "")), "itemId": mapped(ref.get("itemId", ""))}
        for ref in context.get("refs") or []
        if isinstance(ref, dict)
    ]
    updated = {
        "projectId": mapped(context.get("projectId", "")),
        "itemId": mapped(context.get("itemId", "")),
        "mode": context.get("mode", ""),
        "scope": context.get("scope", ""),
        "refs": refs,
        "source": "import",
    }
    original_refs = [{"projectId": ref.get("projectId", ""), "itemId": ref.get("itemId", "")} for ref in context.get("refs") or [] if isinstance(ref, dict)]
    unchanged = (
        updated["projectId"] == context.get("projectId", "")
        and updated["itemId"] == context.get("itemId", "")
        and refs == original_refs
    )
    return None if unchanged else updated


def read_context_pointer(context_file: Path) -> dict:
    try:
        return json.loads(context_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


# ------------------------------------------------------------------------- main


def main(argv: list[str] | None = None, client: ApiClient | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python3 -m task_viewer.import_markdown", description=__doc__.splitlines()[0])
    parser.add_argument("--task-file", type=Path, default=TASK_FILE)
    parser.add_argument("--meta-file", type=Path, help="default: <task-file stem>.meta.md next to the task file")
    parser.add_argument("--dry-run", action="store_true", help="build and check the snapshot without importing")
    parser.add_argument("--show-snapshot", action="store_true", help="print the snapshot JSON (with --dry-run)")
    args = parser.parse_args(argv)

    task_file: Path = args.task_file
    meta_file: Path = args.meta_file or task_file.with_name(f"{task_file.stem}.meta.md")
    markdown = task_file.read_text(encoding="utf-8")
    meta_text = meta_file.read_text(encoding="utf-8") if meta_file.exists() else ""
    period = task_file.stem

    snapshot, report = build_snapshot(markdown, meta_text, period)
    workspace_ids = {entry["from"]: entry["to"] for entry in report["remapped"] if entry["type"] == "workspace"}
    differences = compare_structure(parse_markdown(markdown), snapshot, workspace_ids)

    print(f"source: {task_file} (+ {meta_file.name if meta_text else 'no meta file'}), period {period}")
    print("counts: " + json.dumps(snapshot_counts(snapshot), ensure_ascii=False))
    print(f"renamed ids: {len(report['remapped'])}")
    for entry in report["remapped"]:
        print(f"  {entry['type']}: {entry['from']} -> {entry['to']}")
    if report["metaDue"]:
        print(f"due dates taken from {meta_file.name} (title had none): {len(report['metaDue'])}")
        for entry in report["metaDue"]:
            print(f"  {entry['id']}: {entry['due']}")
    for entry in report["droppedRelated"]:
        print(f"warning: {entry['project']}: Related line has no link and was not imported: {entry['related']}")
    planned_context = remap_context(report, read_context_pointer(CONTEXT_FILE))
    if planned_context:
        print(
            "the selected context points to renamed IDs and will be carried over on import: "
            f"{planned_context['projectId']} / {planned_context['itemId'] or '-'}"
        )

    if differences:
        print(f"parity check FAILED ({len(differences)} differences); nothing was imported:", file=sys.stderr)
        for difference in differences:
            print(f"  {difference}", file=sys.stderr)
        return EXIT_VALIDATION
    print("parity check passed: the snapshot shows the same projects, items, hierarchy, and dates as the current viewer")

    if args.dry_run:
        if args.show_snapshot:
            print(json.dumps(snapshot, ensure_ascii=False, indent=2))
        print("dry run: nothing was imported")
        return EXIT_OK

    client = client or ApiClient()
    try:
        result = client.post_import(snapshot)
        stored = client.get_tasks()
    except CliError as error:
        print(f"error: {error.message}", file=sys.stderr)
        return error.code
    after = compare_structure(parse_markdown(markdown), stored, workspace_ids)
    if after:
        print("warning: stored data differs from the Markdown view:", file=sys.stderr)
        for difference in after:
            print(f"  {difference}", file=sys.stderr)
        return EXIT_VALIDATION
    print(f"imported into the task database at revision {result['revision']} and verified against the stored data")

    try:
        updated_context = remap_context(report, client.get_context().get("context") or {})
        if updated_context:
            client.set_context(updated_context)
            print(f"carried the selected context over to the new IDs: {updated_context['projectId']} / {updated_context['itemId'] or '-'}")
    except CliError as error:
        print(f"warning: could not carry over the selected context ({error.message}); reselect it in the viewer", file=sys.stderr)
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
