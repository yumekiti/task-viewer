"""Task CLI for AI sessions: read and write tasks through the server API.

Spec: docs/spec/task-cli.md. The CLI never opens the database; it talks to the
running server so every write goes through the shared store rules.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

EXIT_OK = 0
EXIT_VALIDATION = 1
EXIT_USAGE = 2
EXIT_CONFLICT = 3
EXIT_UNREACHABLE = 4

DEFAULT_API_URL = "http://127.0.0.1:80"
START_HINT = "start the server with: docker compose up -d api"
NULL_WORDS = {"none", "null"}


class CliError(Exception):
    def __init__(self, code: int, message: str, payload: dict | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.payload = payload or {"error": message}


class ApiClient:
    def __init__(self, base_url: str | None = None):
        self.base_url = (base_url or os.environ.get("TASK_API_URL") or DEFAULT_API_URL).rstrip("/")

    def get_tasks(self) -> dict:
        return self._request("GET", "/api/tasks")

    def post_backup(self, keep: int = 10) -> dict:
        return self._request("POST", "/api/tasks/backup", {"keep": keep})

    def get_history(self, limit: int = 20, item: str | None = None) -> dict:
        query = f"limit={int(limit)}" + (f"&item={urllib.parse.quote(item)}" if item else "")
        return self._request("GET", f"/api/tasks/history?{query}")

    def get_context(self, today: int | None = None) -> dict:
        return self._request("GET", "/api/context" + (f"?today={int(today)}" if today is not None else ""))

    def set_context(self, context: dict) -> dict:
        return self._request("POST", "/api/context", context)

    def post_import(self, snapshot: dict) -> dict:
        return self._request("POST", "/api/tasks/import", {"source": "import", "snapshot": snapshot})

    def post_operations(self, operations: list[dict], base_revision: int) -> dict:
        return self._request(
            "POST",
            "/api/tasks/operations",
            {"source": "cli", "operations": operations},
            {"If-Match": f'"rev-{base_revision}"'},
        )

    def _request(self, method: str, path: str, body: dict | None = None, headers: dict | None = None) -> dict:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        request = urllib.request.Request(self.base_url + path, data=data, method=method)
        request.add_header("Accept", "application/json")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        for key, value in (headers or {}).items():
            request.add_header(key, value)
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            try:
                payload = json.loads(error.read().decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                payload = {"error": "http", "message": f"HTTP {error.code}"}
            if isinstance(payload.get("detail"), (list, dict)):
                payload = {"error": "validation", "message": json.dumps(payload["detail"], ensure_ascii=False)}
            code = {412: EXIT_CONFLICT, 428: EXIT_USAGE, 503: EXIT_UNREACHABLE}.get(error.code, EXIT_VALIDATION)
            raise CliError(code, payload.get("message") or f"HTTP {error.code}", payload) from error
        except (urllib.error.URLError, OSError) as error:
            raise CliError(
                EXIT_UNREACHABLE,
                f"cannot reach the task server at {self.base_url}: {error}; {START_HINT}",
                {"error": "unreachable", "message": f"cannot reach {self.base_url}", "hint": START_HINT},
            ) from error


# --------------------------------------------------------------------- parsing


def build_parser() -> argparse.ArgumentParser:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--json", action="store_true", help="print machine-readable JSON")

    write = argparse.ArgumentParser(add_help=False)
    write.add_argument("--base-revision", type=int, help="revision you read before deciding; fail with exit 3 if it changed")

    parser = argparse.ArgumentParser(prog="python3 -m api.tasks", description="Read and write tasks through the task server.")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("list", parents=[common], help="list items")
    p.add_argument("--project")
    p.add_argument("--status", choices=["open", "done", "all"], default="open")
    p.add_argument("--kind")

    p = sub.add_parser("show", parents=[common], help="show one item with its parent and children")
    p.add_argument("id")

    sub.add_parser("projects", parents=[common], help="list projects")

    p = sub.add_parser("export", parents=[common], help="export all tasks as JSON")
    p.add_argument("--output", help="file path (inside the container); default is stdout")

    p = sub.add_parser("history", parents=[common], help="show recent changes (newest first)")
    p.add_argument("--limit", type=int, default=20)
    p.add_argument("--item", help="only changes that touched this Item or Project id")

    p = sub.add_parser("backup", parents=[common], help="copy the database into data/backups/ (keeps the newest N)")
    p.add_argument("--keep", type=int, default=10)

    p = sub.add_parser("add", parents=[common, write], help="add an item")
    p.add_argument("title")
    p.add_argument("--project")
    p.add_argument("--parent")
    p.add_argument("--in-context", action="store_true", help="add to the currently focused Project/Item")
    p.add_argument("--id")
    p.add_argument("--kind", default="task")
    p.add_argument("--status")
    p.add_argument("--due")
    p.add_argument("--start")
    p.add_argument("--priority")
    p.add_argument("--assignee")
    p.add_argument("--recurrence", help="daily, every:N, weekly:mon,thu or monthly:D")
    p.add_argument("--tags")

    p = sub.add_parser("update", parents=[common, write], help="change fields of an item ('none' clears a value)")
    p.add_argument("id")
    p.add_argument("--title")
    p.add_argument("--kind")
    p.add_argument("--status")
    p.add_argument("--due")
    p.add_argument("--start")
    p.add_argument("--priority")
    p.add_argument("--owner")
    p.add_argument("--assignee")
    p.add_argument("--blocked-by")
    p.add_argument("--recurrence", help="daily, every:N, weekly:mon,thu or monthly:D; none clears it")
    p.add_argument("--tags")

    for name, help_text in (("done", "complete an item"), ("reopen", "reopen an item"), ("delete", "delete an item without children")):
        p = sub.add_parser(name, parents=[common, write], help=help_text)
        p.add_argument("id")

    p = sub.add_parser("move", parents=[common, write], help="move an item")
    p.add_argument("id")
    p.add_argument("--project")
    target = p.add_mutually_exclusive_group()
    target.add_argument("--parent")
    target.add_argument("--root", action="store_true", help="move directly under the project")
    position = p.add_mutually_exclusive_group()
    position.add_argument("--before")
    position.add_argument("--after")
    position.add_argument("--first", action="store_true")
    position.add_argument("--last", action="store_true")

    p = sub.add_parser("add-project", parents=[common, write], help="add a project")
    p.add_argument("title")
    p.add_argument("--workspace", required=True)
    p.add_argument("--id")
    p.add_argument("--status")
    p.add_argument("--period")
    p.add_argument("--keywords")

    p = sub.add_parser("update-project", parents=[common, write], help="change a project (e.g. --status closed)")
    p.add_argument("id")
    p.add_argument("--title")
    p.add_argument("--status")
    p.add_argument("--period")
    p.add_argument("--workspace")
    p.add_argument("--keywords")

    p = sub.add_parser("delete-project", parents=[common, write], help="delete a project that has no items")
    p.add_argument("id")

    return parser


def nullable(value: str | None) -> str | None:
    if value is None:
        return None
    return None if value.strip().lower() in NULL_WORDS else value


def tag_list(value: str) -> list[str]:
    return [] if value.strip().lower() in NULL_WORDS else [part.strip() for part in value.split(",") if part.strip()]


# -------------------------------------------------------------------- commands


def resolve_in_context(client: ApiClient) -> tuple[str, str | None]:
    """Where --in-context adds: docs/spec/task-cli.md (same rule as append-routing)."""
    state = client.get_context() or {}
    target = state.get("addTarget") or {}
    if target.get("ok"):
        return target["projectId"], target.get("parentId")
    selections = (state.get("context") or {}).get("selections") or []
    if target.get("reason") == "ambiguous":
        listed = ", ".join(f"{entry.get('projectId')}/{entry.get('itemId') or '-'}" for entry in selections)
        raise CliError(
            EXIT_VALIDATION,
            f"{len(selections)} items are selected ({listed}); pass --project (and --parent) to choose one",
            {"error": "ambiguous_context", "message": "several items are selected", "selections": selections},
        )
    message = target.get("message") or "nothing is selected"
    raise CliError(EXIT_VALIDATION, f"{message} in the viewer; pass --project (and --parent) instead", {"error": "no_context", "message": message})


def build_operations(args: argparse.Namespace, client: ApiClient) -> list[dict]:
    operation = build_operation(args, client)
    if operation["op"] == "add_project":
        # A fresh database has no workspaces; create the named one in the same atomic batch.
        workspaces = {entry["id"] for entry in client.get_tasks().get("workspaces", [])}
        if operation["workspace"] not in workspaces:
            return [{"op": "add_workspace", "id": operation["workspace"], "label": operation["workspace"]}, operation]
    return [operation]


def build_operation(args: argparse.Namespace, client: ApiClient) -> dict:
    command = args.command
    if command == "add":
        if args.in_context:
            if args.project or args.parent:
                raise CliError(EXIT_USAGE, "--in-context cannot be combined with --project/--parent")
            project, parent = resolve_in_context(client)
        else:
            if not args.project:
                raise CliError(EXIT_USAGE, "add needs --project or --in-context")
            project, parent = args.project, args.parent
        op = {"op": "add_item", "project": project, "title": args.title, "kind": args.kind}
        if parent:
            op["parent"] = parent
        for field in ("id", "status", "due", "start", "priority", "assignee", "recurrence"):
            if getattr(args, field):
                op[field] = getattr(args, field)
        if args.tags:
            op["tags"] = tag_list(args.tags)
        return op
    if command == "update":
        op: dict = {"op": "update_item", "id": args.id}
        for attr, field in (
            ("title", "title"),
            ("kind", "kind"),
            ("status", "status"),
            ("due", "due"),
            ("start", "start"),
            ("priority", "priority"),
            ("owner", "owner"),
            ("assignee", "assignee"),
            ("blocked_by", "blockedBy"),
            ("recurrence", "recurrence"),
        ):
            value = getattr(args, attr)
            if value is not None:
                op[field] = value if field in {"title", "kind", "status", "priority"} else nullable(value)
        if args.tags is not None:
            op["tags"] = tag_list(args.tags)
        if len(op) == 2:
            raise CliError(EXIT_USAGE, "update needs at least one field option")
        return op
    if command == "done":
        return {"op": "complete_item", "id": args.id}
    if command == "reopen":
        return {"op": "reopen_item", "id": args.id}
    if command == "delete":
        return {"op": "delete_item", "id": args.id}
    if command == "move":
        op = {"op": "move_item", "id": args.id}
        if args.project:
            op["project"] = args.project
        if args.root:
            op["parent"] = None
        elif args.parent:
            op["parent"] = args.parent
        if args.before:
            op["position"] = {"before": args.before}
        elif args.after:
            op["position"] = {"after": args.after}
        elif args.first:
            op["position"] = "first"
        elif args.last:
            op["position"] = "last"
        return op
    if command == "add-project":
        op = {"op": "add_project", "title": args.title, "workspace": args.workspace}
        for field in ("id", "status", "period"):
            if getattr(args, field):
                op[field] = getattr(args, field)
        if args.keywords:
            op["keywords"] = tag_list(args.keywords)
        return op
    if command == "update-project":
        op = {"op": "update_project", "id": args.id}
        for field in ("title", "status", "workspace"):
            if getattr(args, field):
                op[field] = getattr(args, field)
        if args.period is not None:
            op["period"] = nullable(args.period)
        if args.keywords is not None:
            op["keywords"] = tag_list(args.keywords)
        if len(op) == 2:
            raise CliError(EXIT_USAGE, "update-project needs at least one field option")
        return op
    if command == "delete-project":
        return {"op": "delete_project", "id": args.id}
    raise CliError(EXIT_USAGE, f"unknown command: {command}")


def run_read(args: argparse.Namespace, client: ApiClient) -> tuple[dict, str]:
    data = client.get_tasks()
    revision = data["revision"]
    items = data["items"]
    projects = {project["id"]: project for project in data["projects"]}

    if args.command == "backup":
        result = client.post_backup(args.keep)
        removed = f"; removed {len(result['removed'])} old backup(s)" if result["removed"] else ""
        return result, f"backed up revision {result['revision']} to {result['directory']}/{result['file']}{removed}"

    if args.command == "history":
        history = client.get_history(args.limit, args.item)
        lines = [
            f"rev {entry['revision']}  {entry['changedAt']}  {entry['source']}  " + "; ".join(describe_operation(op) for op in entry["operations"])
            for entry in history["entries"]
        ]
        return history, "\n".join(lines) or "(no changes yet)"

    if args.command == "export":
        if args.output:
            Path(args.output).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            return {"revision": revision, "output": args.output}, f"exported revision {revision} to {args.output}"
        return data, json.dumps(data, ensure_ascii=False, indent=2)

    if args.command == "projects":
        rows = [
            {**project, "open": sum(1 for item in items if item["project"] == project["id"] and is_open(item))}
            for project in data["projects"]
        ]
        text = "\n".join(f"{row['id']}  [{row['status']}]  {row['title']}  open:{row['open']}" for row in rows)
        return {"revision": revision, "projects": rows}, text or "(no projects)"

    if args.command == "show":
        item = next((entry for entry in items if entry["id"] == args.id), None)
        if item is None:
            raise CliError(EXIT_VALIDATION, f"item not found: {args.id}", {"error": "not_found", "message": f"item not found: {args.id}"})
        parent = next((entry for entry in items if entry["id"] == item["parent"]), None)
        children = [entry for entry in items if entry["parent"] == item["id"]]
        payload = {"revision": revision, "item": item, "project": projects.get(item["project"]), "parent": parent, "children": children}
        lines = [format_item(item), f"  project: {item['project']}", f"  parent: {parent['id'] if parent else '-'}"]
        lines += [f"  child: {format_item(child)}" for child in children]
        return payload, "\n".join(lines)

    # list
    selected = [
        item
        for item in items
        if (not args.project or item["project"] == args.project)
        and (not args.kind or item["kind"] == args.kind)
        and (args.status == "all" or (args.status == "open" and is_open(item)) or (args.status == "done" and is_done(item)))
    ]
    text = "\n".join(format_item(item) for item in selected)
    return {"revision": revision, "items": selected}, text or "(no items)"


def describe_operation(op: dict) -> str:
    """Short human summary of one history operation, e.g. "complete_item monitoring-alerts"."""
    name = op.get("op", "?")
    target = op.get("id") or op.get("project") or ""
    if name == "add_item":
        details = [f"title={op.get('title', '')}"] + ([f"parent={op['parent']}"] if op.get("parent") else [])
    elif name == "load_snapshot":
        details = [f"projects={op.get('projects')}", f"items={op.get('items')}"]
    else:
        details = [f"{key}={op[key]}" for key in ("status", "title", "due", "parent") if key in op]
    return " ".join(part for part in [name, target, *details] if part)


def is_open(item: dict) -> bool:
    return item["kind"] in {"task", "schedule"} and item["status"] not in {"done", "closed"}


def is_done(item: dict) -> bool:
    return item["kind"] in {"task", "schedule"} and item["status"] in {"done", "closed"}


def format_item(item: dict) -> str:
    marker = "[x]" if is_done(item) else "[ ]" if item["kind"] in {"task", "schedule"} else " - "
    due = f"  due:{item['due']}" if item.get("due") else ""
    status = "" if item["status"] in {"open", "done", "context"} else f"  [{item['status']}]"
    priority = f"  priority:{item['priority']}" if item.get("priority") not in {None, "", "normal"} else ""
    start = f"  start:{item['start']}" if item.get("start") else ""
    tags = f"  labels:{','.join(item['tags'])}" if item.get("tags") else ""
    repeat = f"  repeat:{item['recurrence']}" if item.get("recurrence") else ""
    return f"{marker} {item['id']}  {item['title']}{due}{start}{status}{priority}{tags}{repeat}"


AUTO_REVISION_ATTEMPTS = 5


def run_write(args: argparse.Namespace, client: ApiClient) -> tuple[dict, str]:
    operations = build_operations(args, client)
    if args.base_revision is not None:
        # The caller decided based on what it read at this revision: never retry silently.
        result = client.post_operations(operations, args.base_revision)
    else:
        # We fetched the revision ourselves, so a conflict only means another write landed in between.
        for attempt in range(AUTO_REVISION_ATTEMPTS):
            try:
                result = client.post_operations(operations, client.get_tasks()["revision"])
                break
            except CliError as error:
                if error.code != EXIT_CONFLICT or attempt == AUTO_REVISION_ATTEMPTS - 1:
                    raise
                time.sleep(random.uniform(0.05, 0.3) * (attempt + 1))
    parts = [f"revision {result['revision']}"]
    if result.get("created"):
        parts.append("created " + ", ".join(result["created"]))
    if result.get("changed"):
        parts.append("changed " + ", ".join(result["changed"]))
    return result, "; ".join(parts)


# Commands that never change tasks, so they need no revision / If-Match.
READ_COMMANDS = {"list", "show", "projects", "export", "history", "backup"}


def main(argv: list[str] | None = None, client: ApiClient | None = None) -> int:
    args = build_parser().parse_args(argv)
    client = client or ApiClient()
    try:
        payload, text = (run_read if args.command in READ_COMMANDS else run_write)(args, client)
    except CliError as error:
        if getattr(args, "json", False):
            print(json.dumps(error.payload, ensure_ascii=False), file=sys.stdout)
        print(f"error: {error.message}", file=sys.stderr)
        return error.code
    if args.json and not (args.command == "export" and not args.output):
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(text)
    return EXIT_OK


if __name__ == "__main__":
    raise SystemExit(main())
