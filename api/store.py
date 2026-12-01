"""SQLite task store: the single place that reads and writes task data.

Only the server process opens the database (see docs/spec/task-store.md).
Every write goes through ``TaskStore.apply`` so the web viewer and the CLI share
the same validation and update rules.
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
from datetime import date, datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from . import recurrence

SCHEMA_VERSION = 1
TIMEZONE = ZoneInfo("Asia/Tokyo")

ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9-]*$")
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")

PROJECT_STATUSES = {"active", "waiting", "blocked", "mostly-done", "closed", "not-started", "recurring", "low-priority"}
ACTION_KINDS = {"task", "schedule"}
REFERENCE_KINDS = {"note", "link", "decision", "completion"}
ITEM_KINDS = ACTION_KINDS | REFERENCE_KINDS
ACTION_STATUSES = {"open", "doing", "waiting", "blocked", "delegated", "verify", "done", "closed"}
REFERENCE_STATUSES = {"context", "waiting", "delegated", "verify", "closed"}
FINISHED_STATUSES = {"done", "closed"}
PRIORITIES = {"high", "normal", "low"}

SCHEMA = """
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE workspaces (
  id       TEXT PRIMARY KEY,
  label    TEXT NOT NULL,
  note     TEXT,
  position INTEGER NOT NULL
);

CREATE TABLE projects (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  title        TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('active','waiting','blocked','mostly-done','closed','not-started','recurring','low-priority')),
  owner        TEXT,
  created      TEXT,
  updated      TEXT,
  closed       TEXT,
  keywords     TEXT NOT NULL DEFAULT '[]',
  links        TEXT NOT NULL DEFAULT '[]',
  period       TEXT,
  position     INTEGER NOT NULL
);

CREATE TABLE items (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  parent_id  TEXT REFERENCES items(id),
  kind       TEXT NOT NULL CHECK (kind IN ('task','schedule','note','link','decision','completion')),
  status     TEXT NOT NULL,
  title      TEXT NOT NULL,
  priority   TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high','normal','low')),
  owner      TEXT,
  assignee   TEXT,
  created    TEXT,
  updated    TEXT,
  start      TEXT,
  due        TEXT,
  completed  TEXT,
  recurrence TEXT,
  blocked_by TEXT,
  source     TEXT,
  tags       TEXT NOT NULL DEFAULT '[]',
  position   INTEGER NOT NULL
);

CREATE TABLE history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  revision   INTEGER NOT NULL,
  changed_at TEXT NOT NULL,
  source     TEXT NOT NULL,
  operations TEXT NOT NULL
);
"""

# API field name -> DB column for item fields that update_item / add_item accept.
ITEM_FIELDS = {
    "title": "title",
    "kind": "kind",
    "status": "status",
    "priority": "priority",
    "owner": "owner",
    "assignee": "assignee",
    "start": "start",
    "due": "due",
    "recurrence": "recurrence",
    "blockedBy": "blocked_by",
    "tags": "tags",
}
PROJECT_FIELDS = {
    "title": "title",
    "status": "status",
    "owner": "owner",
    "keywords": "keywords",
    "links": "links",
    "period": "period",
    "workspace": "workspace_id",
}
JSON_LIST_COLUMNS = {"tags", "keywords", "links"}
DATE_COLUMNS = {"start", "due", "created", "updated", "completed", "closed"}


class StoreError(Exception):
    status_code = 400

    def __init__(self, message: str, *, operation: int | None = None, field: str | None = None):
        super().__init__(message)
        self.message = message
        self.operation = operation
        self.field = field

    def to_dict(self) -> dict:
        body: dict[str, Any] = {"error": self.error_code, "message": self.message}
        if self.operation is not None:
            body["operation"] = self.operation
        if self.field is not None:
            body["field"] = self.field
        return body

    error_code = "error"


class ValidationError(StoreError):
    status_code = 422
    error_code = "validation"


class NotFoundError(StoreError):
    status_code = 404
    error_code = "not_found"


class ConflictError(StoreError):
    status_code = 412
    error_code = "conflict"

    def __init__(self, current_revision: int):
        super().__init__(f"revision is {current_revision}; reload and retry")
        self.current_revision = current_revision

    def to_dict(self) -> dict:
        body = super().to_dict()
        body["revision"] = self.current_revision
        return body


class StoreUnavailableError(StoreError):
    status_code = 503
    error_code = "unavailable"


def today_iso() -> str:
    return datetime.now(TIMEZONE).date().isoformat()


def now_iso() -> str:
    return datetime.now(TIMEZONE).isoformat(timespec="seconds")


class TaskStore:
    def __init__(self, db_path: Path, *, clock=today_iso, now=now_iso):
        self.db_path = Path(db_path)
        self._lock = threading.Lock()
        self._conn: sqlite3.Connection | None = None
        self._today = clock
        self._now = now

    # ------------------------------------------------------------------ setup

    def _connection(self) -> sqlite3.Connection:
        if self._conn is None:
            try:
                self.db_path.parent.mkdir(parents=True, exist_ok=True)
                conn = sqlite3.connect(self.db_path, check_same_thread=False, isolation_level=None)
                conn.row_factory = sqlite3.Row
                conn.execute("PRAGMA foreign_keys = ON")
                conn.execute("PRAGMA journal_mode = DELETE")
                self._ensure_schema(conn)
            except sqlite3.Error as error:
                raise StoreUnavailableError(f"cannot open task database: {error}") from error
            self._conn = conn
        return self._conn

    def _ensure_schema(self, conn: sqlite3.Connection) -> None:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version == SCHEMA_VERSION:
            return
        if version > SCHEMA_VERSION:
            raise StoreUnavailableError(f"database schema {version} is newer than supported {SCHEMA_VERSION}")
        if version == 0:
            conn.execute("BEGIN IMMEDIATE")
            try:
                # executescript() would commit implicitly, so run the statements one by one inside the transaction.
                for statement in filter(None, (part.strip() for part in SCHEMA.split(";"))):
                    conn.execute(statement)
                conn.execute("INSERT INTO meta (key, value) VALUES ('revision', '0'), ('updated_at', ?)", (self._now(),))
                conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None

    # ------------------------------------------------------------------ reads

    def revision(self) -> int:
        with self._lock:
            return self._revision(self._connection())

    def export(self) -> dict:
        with self._lock:
            return self._export(self._connection())

    def backup(self, backup_dir: Path, keep: int = 10) -> dict:
        """Copy the live database with SQLite's online backup API and keep only the newest `keep` copies."""
        keep = max(1, int(keep))
        backup_dir = Path(backup_dir)
        backup_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(TIMEZONE).strftime("%Y%m%d-%H%M%S")
        target_path = backup_dir / f"tasks-{stamp}.db"
        counter = 2
        while target_path.exists():
            target_path = backup_dir / f"tasks-{stamp}-{counter}.db"
            counter += 1
        with self._lock:
            source = self._connection()
            target = sqlite3.connect(target_path)
            try:
                source.backup(target)
            finally:
                target.close()
            revision = self._revision(source)
        existing = sorted(backup_dir.glob("tasks-*.db"), key=lambda path: path.stat().st_mtime, reverse=True)
        removed = []
        for old in existing[keep:]:
            old.unlink()
            removed.append(old.name)
        return {"file": target_path.name, "revision": revision, "kept": min(len(existing), keep), "removed": removed}

    def history(self, limit: int = 20, item: str | None = None) -> list[dict]:
        """Most recent changes first: who (source) changed what (operations) and when.

        With ``item``, only the changes that touched that Item or Project, keeping just those operations.
        """
        limit = max(1, min(int(limit), 200))
        with self._lock:
            conn = self._connection()
            if item is None:
                rows = conn.execute(
                    "SELECT revision, changed_at, source, operations FROM history ORDER BY id DESC LIMIT ?", (limit,)
                ).fetchall()
            else:
                # The id appears quoted inside the JSON, so LIKE narrows the rows before parsing them.
                rows = conn.execute(
                    "SELECT revision, changed_at, source, operations FROM history WHERE operations LIKE ? ORDER BY id DESC LIMIT 2000",
                    (f'%"{item}"%',),
                ).fetchall()
        entries = []
        for row in rows:
            operations = json.loads(row["operations"])
            if item is not None:
                operations = [op for op in operations if item in (op.get("id"), op.get("project"), op.get("parent"))]
                if not operations:
                    continue
            entries.append({"revision": row["revision"], "changedAt": row["changed_at"], "source": row["source"], "operations": operations})
            if len(entries) >= limit:
                break
        return entries

    def is_empty(self) -> bool:
        with self._lock:
            conn = self._connection()
            return conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0] == 0

    def _revision(self, conn: sqlite3.Connection) -> int:
        return int(conn.execute("SELECT value FROM meta WHERE key = 'revision'").fetchone()[0])

    def _export(self, conn: sqlite3.Connection) -> dict:
        workspaces = [
            {"id": row["id"], "label": row["label"], "note": row["note"]}
            for row in conn.execute("SELECT * FROM workspaces ORDER BY position, id")
        ]
        projects = [
            {
                "id": row["id"],
                "workspace": row["workspace_id"],
                "title": row["title"],
                "status": row["status"],
                "owner": row["owner"],
                "created": row["created"],
                "updated": row["updated"],
                "closed": row["closed"],
                "keywords": json.loads(row["keywords"]),
                "links": json.loads(row["links"]),
                "period": row["period"],
            }
            for row in conn.execute(
                "SELECT p.* FROM projects p JOIN workspaces w ON w.id = p.workspace_id ORDER BY w.position, p.position, p.id"
            )
        ]
        items = [item_row_to_dict(row) for row in self._ordered_items(conn)]
        return {
            "schemaVersion": SCHEMA_VERSION,
            "revision": self._revision(conn),
            "updatedAt": conn.execute("SELECT value FROM meta WHERE key = 'updated_at'").fetchone()[0],
            "workspaces": workspaces,
            "projects": projects,
            "items": items,
        }

    def _ordered_items(self, conn: sqlite3.Connection) -> list[sqlite3.Row]:
        """Items in display order: per project, depth-first by position."""
        rows = conn.execute("SELECT * FROM items ORDER BY position, id").fetchall()
        children: dict[tuple[str, str | None], list[sqlite3.Row]] = {}
        for row in rows:
            children.setdefault((row["project_id"], row["parent_id"]), []).append(row)
        project_ids = [
            row["id"]
            for row in conn.execute(
                "SELECT p.id FROM projects p JOIN workspaces w ON w.id = p.workspace_id ORDER BY w.position, p.position, p.id"
            )
        ]
        ordered: list[sqlite3.Row] = []

        def walk(project_id: str, parent_id: str | None) -> None:
            for row in children.get((project_id, parent_id), []):
                ordered.append(row)
                walk(project_id, row["id"])

        for project_id in project_ids:
            walk(project_id, None)
        return ordered

    # ----------------------------------------------------------------- writes

    def apply(self, operations: list[dict], *, base_revision: int, source: str) -> dict:
        if not isinstance(operations, list) or not operations:
            raise ValidationError("operations must be a non-empty list")
        source = str(source or "unknown").strip() or "unknown"
        with self._lock:
            conn = self._connection()
            try:
                conn.execute("BEGIN IMMEDIATE")
            except sqlite3.Error as error:
                raise StoreUnavailableError(f"cannot start a write: {error}") from error
            try:
                current = self._revision(conn)
                if base_revision != current:
                    raise ConflictError(current)
                result = {"created": [], "changed": []}
                for index, operation in enumerate(operations):
                    try:
                        self._apply_one(conn, operation, source, result)
                        self._validate(conn)
                    except StoreError as error:
                        if error.operation is None and not isinstance(error, ConflictError):
                            error.operation = index
                        raise
                    except sqlite3.IntegrityError as error:
                        raise ValidationError(str(error), operation=index) from error
                new_revision = current + 1
                conn.execute("UPDATE meta SET value = ? WHERE key = 'revision'", (str(new_revision),))
                conn.execute("UPDATE meta SET value = ? WHERE key = 'updated_at'", (self._now(),))
                conn.execute(
                    "INSERT INTO history (revision, changed_at, source, operations) VALUES (?, ?, ?, ?)",
                    (new_revision, self._now(), source, json.dumps(operations, ensure_ascii=False)),
                )
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise
        result["revision"] = new_revision
        result["changed"] = [item for item in dict.fromkeys(result["changed"]) if item not in result["created"]]
        return result

    def load_snapshot(self, snapshot: dict, *, source: str) -> dict:
        """Load a full snapshot (JSON export format) into an empty database.

        Used by the one-time Markdown import and for restoring an export. Refuses
        when any project already exists, so data is never imported twice.
        """
        if not isinstance(snapshot, dict):
            raise ValidationError("snapshot must be an object")
        for key in ("workspaces", "projects", "items"):
            if not isinstance(snapshot.get(key), list):
                raise ValidationError(f"snapshot.{key} must be a list", field=key)
        with self._lock:
            conn = self._connection()
            conn.execute("BEGIN IMMEDIATE")
            try:
                if conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0]:
                    raise ValidationError("database already has projects; import only into an empty database")
                for position, workspace in enumerate(snapshot["workspaces"]):
                    conn.execute(
                        "INSERT INTO workspaces (id, label, note, position) VALUES (?, ?, ?, ?)",
                        (workspace.get("id"), workspace.get("label") or workspace.get("id"), workspace.get("note"), position),
                    )
                positions: dict[str, int] = {}
                for project in snapshot["projects"]:
                    status = project.get("status") or "active"
                    check_choice(status, PROJECT_STATUSES, "status")
                    position = positions.get(project.get("workspace"), 0)
                    positions[project.get("workspace")] = position + 1
                    conn.execute(
                        """INSERT INTO projects (id, workspace_id, title, status, owner, created, updated, closed, keywords, links, period, position)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            project.get("id"),
                            project.get("workspace"),
                            project.get("title"),
                            status,
                            project.get("owner"),
                            project.get("created"),
                            project.get("updated"),
                            project.get("closed"),
                            json_list(project.get("keywords") or [], "keywords"),
                            json_links(project.get("links") or []),
                            project.get("period"),
                            position,
                        ),
                    )
                sibling_counts: dict[tuple[str, str | None], int] = {}
                for item in snapshot["items"]:
                    key = (item.get("project"), item.get("parent"))
                    position = sibling_counts.get(key, 0)
                    sibling_counts[key] = position + 1
                    priority = item.get("priority") or "normal"
                    check_choice(priority, PRIORITIES, "priority")
                    conn.execute(
                        """INSERT INTO items (id, project_id, parent_id, kind, status, title, priority, owner, assignee,
                                              created, updated, start, due, completed, recurrence, blocked_by, source, tags, position)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            item.get("id"),
                            item.get("project"),
                            item.get("parent"),
                            item.get("kind"),
                            item.get("status"),
                            item.get("title"),
                            priority,
                            item.get("owner"),
                            item.get("assignee"),
                            item.get("created"),
                            item.get("updated"),
                            item.get("start"),
                            item.get("due"),
                            item.get("completed"),
                            item.get("recurrence"),
                            item.get("blockedBy"),
                            item.get("source") or source,
                            json_list(item.get("tags") or [], "tags"),
                            position,
                        ),
                    )
                self._validate(conn)
                new_revision = self._revision(conn) + 1
                conn.execute("UPDATE meta SET value = ? WHERE key = 'revision'", (str(new_revision),))
                conn.execute("UPDATE meta SET value = ? WHERE key = 'updated_at'", (self._now(),))
                summary = {
                    "op": "load_snapshot",
                    "workspaces": len(snapshot["workspaces"]),
                    "projects": len(snapshot["projects"]),
                    "items": len(snapshot["items"]),
                }
                conn.execute(
                    "INSERT INTO history (revision, changed_at, source, operations) VALUES (?, ?, ?, ?)",
                    (new_revision, self._now(), source, json.dumps([summary], ensure_ascii=False)),
                )
                conn.execute("COMMIT")
            except sqlite3.IntegrityError as error:
                conn.execute("ROLLBACK")
                raise ValidationError(str(error)) from error
            except Exception:
                conn.execute("ROLLBACK")
                raise
        return {"revision": new_revision, **{key: value for key, value in summary.items() if key != "op"}}

    def _apply_one(self, conn: sqlite3.Connection, operation: dict, source: str, result: dict) -> None:
        if not isinstance(operation, dict):
            raise ValidationError("operation must be an object")
        op = operation.get("op")
        handler = {
            "add_workspace": self._add_workspace,
            "add_project": self._add_project,
            "update_project": self._update_project,
            "add_item": self._add_item,
            "update_item": self._update_item,
            "complete_item": self._complete_item,
            "reopen_item": self._reopen_item,
            "move_item": self._move_item,
            "delete_item": self._delete_item,
            "delete_project": self._delete_project,
        }.get(op)
        if handler is None:
            raise ValidationError(f"unknown op: {op!r}", field="op")
        handler(conn, operation, source, result)

    # -- workspaces / projects

    def _add_workspace(self, conn, op, source, result) -> None:
        workspace_id = require_text(op, "id")
        check_new_id(conn, workspace_id)
        label = require_text(op, "label")
        position = next_position(conn, "SELECT MAX(position) FROM workspaces", ())
        conn.execute(
            "INSERT INTO workspaces (id, label, note, position) VALUES (?, ?, ?, ?)",
            (workspace_id, label, optional_text(op, "note"), position),
        )
        result["created"].append(workspace_id)

    def _add_project(self, conn, op, source, result) -> None:
        workspace = require_text(op, "workspace")
        if not row_exists(conn, "workspaces", workspace):
            raise NotFoundError(f"workspace not found: {workspace}", field="workspace")
        title = require_text(op, "title")
        project_id = op.get("id") or unique_id(conn, slug_ascii(title) or "project")
        check_new_id(conn, project_id)
        status = op.get("status") or "active"
        check_choice(status, PROJECT_STATUSES, "status")
        today = self._today()
        position = next_position(conn, "SELECT MAX(position) FROM projects WHERE workspace_id = ?", (workspace,))
        conn.execute(
            """INSERT INTO projects (id, workspace_id, title, status, owner, created, updated, closed, keywords, links, period, position)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                project_id,
                workspace,
                title,
                status,
                optional_text(op, "owner"),
                today,
                today,
                today if status == "closed" else None,
                json_list(op.get("keywords", []), "keywords"),
                json_links(op.get("links", [])),
                optional_text(op, "period"),
                position,
            ),
        )
        result["created"].append(project_id)

    def _update_project(self, conn, op, source, result) -> None:
        project_id = require_text(op, "id")
        row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        if row is None:
            raise NotFoundError(f"project not found: {project_id}", field="id")
        updates: dict[str, Any] = {}
        for field, column in PROJECT_FIELDS.items():
            if field not in op:
                continue
            value = op[field]
            if field == "title":
                value = require_text(op, "title")
            elif field == "status":
                check_choice(value, PROJECT_STATUSES, "status")
            elif field == "workspace":
                value = require_text(op, "workspace")
                if not row_exists(conn, "workspaces", value):
                    raise NotFoundError(f"workspace not found: {value}", field="workspace")
            elif field == "keywords":
                value = json_list(value, "keywords")
            elif field == "links":
                value = json_links(value)
            else:
                value = optional_text(op, field)
            updates[column] = value
        if not updates:
            raise ValidationError("no fields to update")
        today = self._today()
        if "status" in updates:
            if updates["status"] == "closed" and row["status"] != "closed":
                updates["closed"] = today
            elif updates["status"] != "closed":
                updates["closed"] = None
        updates["updated"] = today
        set_columns(conn, "projects", project_id, updates)
        result["changed"].append(project_id)

    # -- items

    def _add_item(self, conn, op, source, result) -> None:
        project_id = require_text(op, "project")
        if not row_exists(conn, "projects", project_id):
            raise NotFoundError(f"project not found: {project_id}", field="project")
        parent_id = op.get("parent")
        if parent_id is not None:
            parent = get_item(conn, parent_id, field="parent")
            if parent["project_id"] != project_id:
                raise ValidationError("parent must belong to the same project", field="parent")
        title = require_text(op, "title")
        kind = op.get("kind") or "task"
        check_choice(kind, ITEM_KINDS, "kind")
        status = op.get("status") or ("open" if kind in ACTION_KINDS else "context")
        check_status(kind, status)
        item_id = op.get("id") or unique_id(conn, f"{parent_id or project_id}-{slug_ascii(title) or ('note' if kind in REFERENCE_KINDS else 'item')}")
        check_new_id(conn, item_id)
        priority = op.get("priority") or "normal"
        check_choice(priority, PRIORITIES, "priority")
        today = self._today()
        finished = kind in ACTION_KINDS and status in FINISHED_STATUSES
        conn.execute(
            """INSERT INTO items (id, project_id, parent_id, kind, status, title, priority, owner, assignee,
                                  created, updated, start, due, completed, recurrence, blocked_by, source, tags, position)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)""",
            (
                item_id,
                project_id,
                parent_id,
                kind,
                status,
                title,
                priority,
                optional_text(op, "owner"),
                optional_text(op, "assignee"),
                today,
                today,
                optional_date(op, "start"),
                optional_date(op, "due"),
                today if finished else None,
                optional_recurrence(op),
                None if finished else optional_text(op, "blockedBy"),
                source,
                json_list(op.get("tags", []), "tags"),
            ),
        )
        place_item(conn, item_id, project_id, parent_id, op.get("position", "last"))
        result["created"].append(item_id)

    def _update_item(self, conn, op, source, result) -> None:
        item_id = require_text(op, "id")
        row = get_item(conn, item_id, field="id")
        updates: dict[str, Any] = {}
        for field, column in ITEM_FIELDS.items():
            if field not in op:
                continue
            value = op[field]
            if field == "title":
                value = require_text(op, "title")
            elif field in {"start", "due"}:
                value = optional_date(op, field)
            elif field == "tags":
                value = json_list(value, "tags")
            elif field == "priority":
                check_choice(value, PRIORITIES, "priority")
            elif field in {"kind", "status"}:
                value = require_text(op, field)
            elif field == "recurrence":
                value = optional_recurrence(op)
            else:
                value = optional_text(op, field)
            updates[column] = value
        if not updates:
            raise ValidationError("no fields to update")
        kind = updates.get("kind", row["kind"])
        status = updates.get("status", row["status"])
        check_choice(kind, ITEM_KINDS, "kind")
        check_status(kind, status)
        updates.update(status_transition(row, kind, status, self._today()))
        updates["updated"] = self._today()
        set_columns(conn, "items", item_id, updates)
        result["changed"].append(item_id)
        # Finishing a recurring task as done (from the edit dialog or a board move) brings the next one.
        if status == "done" and not (row["kind"] in ACTION_KINDS and row["status"] in FINISHED_STATUSES):
            spawn_next_occurrence(conn, get_item(conn, item_id, field="id"), source, self._today(), result)

    def _complete_item(self, conn, op, source, result) -> None:
        item_id = require_text(op, "id")
        row = get_item(conn, item_id, field="id")
        if row["kind"] not in ACTION_KINDS:
            raise ValidationError(f"only task/schedule items can be completed (kind is {row['kind']})", field="id")
        updates = {"status": "done", **status_transition(row, row["kind"], "done", self._today()), "updated": self._today()}
        set_columns(conn, "items", item_id, updates)
        result["changed"].append(item_id)
        if row["status"] not in FINISHED_STATUSES:
            spawn_next_occurrence(conn, get_item(conn, item_id, field="id"), source, self._today(), result)

    def _reopen_item(self, conn, op, source, result) -> None:
        item_id = require_text(op, "id")
        row = get_item(conn, item_id, field="id")
        if row["kind"] not in ACTION_KINDS:
            raise ValidationError(f"only task/schedule items can be reopened (kind is {row['kind']})", field="id")
        updates = {"status": "open", **status_transition(row, row["kind"], "open", self._today()), "updated": self._today()}
        set_columns(conn, "items", item_id, updates)
        result["changed"].append(item_id)

    def _move_item(self, conn, op, source, result) -> None:
        item_id = require_text(op, "id")
        row = get_item(conn, item_id, field="id")
        target_project = op.get("project") or row["project_id"]
        if not row_exists(conn, "projects", target_project):
            raise NotFoundError(f"project not found: {target_project}", field="project")
        if "parent" in op:
            target_parent = op["parent"]
        elif target_project != row["project_id"]:
            target_parent = None
        else:
            target_parent = row["parent_id"]
        if target_parent is not None:
            parent = get_item(conn, target_parent, field="parent")
            if parent["project_id"] != target_project:
                raise ValidationError("parent must belong to the target project", field="parent")
            if target_parent == item_id or target_parent in descendant_ids(conn, item_id):
                raise ValidationError("an item cannot be moved under itself or its descendants", field="parent")
        if target_project != row["project_id"]:
            moved = [item_id, *descendant_ids(conn, item_id)]
            conn.executemany("UPDATE items SET project_id = ? WHERE id = ?", [(target_project, moved_id) for moved_id in moved])
            result["changed"].extend(moved)
        conn.execute("UPDATE items SET parent_id = ?, updated = ? WHERE id = ?", (target_parent, self._today(), item_id))
        renumber_siblings(conn, row["project_id"], row["parent_id"])
        place_item(conn, item_id, target_project, target_parent, op.get("position", "last"))
        result["changed"].append(item_id)

    def _delete_project(self, conn, op, source, result) -> None:
        project_id = require_text(op, "id")
        if not row_exists(conn, "projects", project_id):
            raise NotFoundError(f"project not found: {project_id}", field="id")
        if conn.execute("SELECT 1 FROM items WHERE project_id = ? LIMIT 1", (project_id,)).fetchone():
            raise ValidationError("project has items; move or delete them first", field="id")
        conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        result["changed"].append(project_id)

    def _delete_item(self, conn, op, source, result) -> None:
        item_id = require_text(op, "id")
        row = get_item(conn, item_id, field="id")
        if conn.execute("SELECT 1 FROM items WHERE parent_id = ? LIMIT 1", (item_id,)).fetchone():
            raise ValidationError("item has children; move or delete them first", field="id")
        conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
        renumber_siblings(conn, row["project_id"], row["parent_id"])
        result["changed"].append(item_id)

    # -- invariants

    def _validate(self, conn: sqlite3.Connection) -> None:
        duplicates = conn.execute(
            """SELECT id FROM (SELECT id FROM workspaces UNION ALL SELECT id FROM projects UNION ALL SELECT id FROM items)
               GROUP BY id HAVING COUNT(*) > 1"""
        ).fetchall()
        if duplicates:
            raise ValidationError(f"duplicate id: {duplicates[0][0]}", field="id")
        items = {row["id"]: row for row in conn.execute("SELECT * FROM items")}
        for row in items.values():
            if not ID_PATTERN.match(row["id"]):
                raise ValidationError(f"invalid id: {row['id']}", field="id")
            parent_id = row["parent_id"]
            if parent_id is not None:
                parent = items.get(parent_id)
                if parent is None:
                    raise ValidationError(f"parent not found: {parent_id}", field="parent")
                if parent["project_id"] != row["project_id"]:
                    raise ValidationError(f"parent of {row['id']} is in another project", field="parent")
            check_status(row["kind"], row["status"])
            if row["kind"] in ACTION_KINDS and row["status"] not in FINISHED_STATUSES and row["completed"] is not None:
                raise ValidationError(f"{row['id']} is not finished but has a completed date", field="completed")
            for column in ("created", "updated", "start", "due", "completed"):
                check_date_value(row[column], column)
        for row in items.values():
            seen = {row["id"]}
            current = row["parent_id"]
            while current is not None:
                if current in seen:
                    raise ValidationError(f"parent cycle at {row['id']}", field="parent")
                seen.add(current)
                current = items[current]["parent_id"]
        for row in conn.execute("SELECT id, created, updated, closed FROM projects"):
            if not ID_PATTERN.match(row["id"]):
                raise ValidationError(f"invalid id: {row['id']}", field="id")
            for column in ("created", "updated", "closed"):
                check_date_value(row[column], column)
        for row in conn.execute("SELECT id FROM workspaces"):
            if not ID_PATTERN.match(row["id"]):
                raise ValidationError(f"invalid id: {row['id']}", field="id")


# ---------------------------------------------------------------------- helpers


def item_row_to_dict(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "project": row["project_id"],
        "parent": row["parent_id"],
        "kind": row["kind"],
        "status": row["status"],
        "title": row["title"],
        "priority": row["priority"],
        "owner": row["owner"],
        "assignee": row["assignee"],
        "created": row["created"],
        "updated": row["updated"],
        "start": row["start"],
        "due": row["due"],
        "completed": row["completed"],
        "recurrence": row["recurrence"],
        "blockedBy": row["blocked_by"],
        "source": row["source"],
        "tags": json.loads(row["tags"]),
    }


def is_actionable(item: dict) -> bool:
    return item["kind"] in ACTION_KINDS and item["status"] not in FINISHED_STATUSES


def status_transition(row: sqlite3.Row, kind: str, status: str, today: str) -> dict:
    """Side effects of a status change, per docs/spec/task-store.md update rules."""
    if kind not in ACTION_KINDS:
        return {"completed": None} if row["completed"] is not None else {}
    was_finished = row["kind"] in ACTION_KINDS and row["status"] in FINISHED_STATUSES
    if status in FINISHED_STATUSES:
        if was_finished:
            return {}
        return {"completed": today, "blocked_by": None}
    return {"completed": None}


def require_text(op: dict, field: str) -> str:
    value = op.get(field)
    if not isinstance(value, str) or not value.strip():
        raise ValidationError(f"{field} is required", field=field)
    return value.strip()


def optional_text(op: dict, field: str) -> str | None:
    value = op.get(field)
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValidationError(f"{field} must be a string or null", field=field)
    return value.strip() or None


def optional_date(op: dict, field: str) -> str | None:
    value = optional_text(op, field)
    check_date_value(value, field)
    return value


def check_date_value(value: str | None, field: str) -> None:
    if value is None:
        return
    if not DATE_PATTERN.match(value):
        raise ValidationError(f"{field} must be YYYY-MM-DD or null", field=field)
    try:
        date.fromisoformat(value)
    except ValueError as error:
        raise ValidationError(f"{field} is not a valid date", field=field) from error


def check_choice(value: Any, allowed: set[str], field: str) -> None:
    if value not in allowed:
        raise ValidationError(f"{field} must be one of {sorted(allowed)}", field=field)


def check_status(kind: str, status: str) -> None:
    allowed = ACTION_STATUSES if kind in ACTION_KINDS else REFERENCE_STATUSES
    if status not in allowed:
        raise ValidationError(f"status for kind {kind} must be one of {sorted(allowed)}", field="status")


def json_list(value: Any, field: str) -> str:
    if isinstance(value, str):
        value = [part.strip() for part in value.split(",") if part.strip()]
    if not isinstance(value, list) or not all(isinstance(entry, str) for entry in value):
        raise ValidationError(f"{field} must be a list of strings", field=field)
    return json.dumps([entry.strip() for entry in value if entry.strip()], ensure_ascii=False)


def json_links(value: Any) -> str:
    if not isinstance(value, list):
        raise ValidationError("links must be a list", field="links")
    links = []
    for entry in value:
        if not isinstance(entry, dict) or not isinstance(entry.get("url"), str) or not entry["url"].strip():
            raise ValidationError("each link needs a url", field="links")
        links.append({"title": str(entry.get("title") or entry["url"]).strip(), "url": entry["url"].strip()})
    return json.dumps(links, ensure_ascii=False)


def slug_ascii(value: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", value).lower()
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", text)).strip("-")[:48].strip("-")


def id_taken(conn: sqlite3.Connection, candidate: str) -> bool:
    return any(row_exists(conn, table, candidate) for table in ("workspaces", "projects", "items"))


def unique_id(conn: sqlite3.Connection, base: str) -> str:
    base = slug_ascii(base) or "item"
    if not id_taken(conn, base):
        return base
    counter = 2
    while id_taken(conn, f"{base}-{counter}"):
        counter += 1
    return f"{base}-{counter}"


def check_new_id(conn: sqlite3.Connection, candidate: Any) -> None:
    if not isinstance(candidate, str) or not ID_PATTERN.match(candidate):
        raise ValidationError("id must match ^[a-z0-9][a-z0-9-]*$", field="id")
    if id_taken(conn, candidate):
        raise ValidationError(f"id already exists: {candidate}", field="id")


def row_exists(conn: sqlite3.Connection, table: str, row_id: Any) -> bool:
    return conn.execute(f"SELECT 1 FROM {table} WHERE id = ?", (row_id,)).fetchone() is not None


def get_item(conn: sqlite3.Connection, item_id: Any, *, field: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
    if row is None:
        raise NotFoundError(f"item not found: {item_id}", field=field)
    return row


def descendant_ids(conn: sqlite3.Connection, item_id: str) -> list[str]:
    found: list[str] = []
    frontier = [item_id]
    while frontier:
        placeholders = ",".join("?" * len(frontier))
        rows = conn.execute(f"SELECT id FROM items WHERE parent_id IN ({placeholders})", frontier).fetchall()
        frontier = [row["id"] for row in rows if row["id"] not in found]
        found.extend(frontier)
    return found


def next_position(conn: sqlite3.Connection, query: str, params: tuple) -> int:
    value = conn.execute(query, params).fetchone()[0]
    return 0 if value is None else int(value) + 1


def sibling_ids(conn: sqlite3.Connection, project_id: str, parent_id: str | None, exclude: str | None = None) -> list[str]:
    rows = conn.execute(
        "SELECT id FROM items WHERE project_id = ? AND parent_id IS ? ORDER BY position, id", (project_id, parent_id)
    ).fetchall()
    return [row["id"] for row in rows if row["id"] != exclude]


def renumber_siblings(conn: sqlite3.Connection, project_id: str, parent_id: str | None) -> None:
    ids = sibling_ids(conn, project_id, parent_id)
    conn.executemany("UPDATE items SET position = ? WHERE id = ?", [(index, item_id) for index, item_id in enumerate(ids)])


def place_item(conn: sqlite3.Connection, item_id: str, project_id: str, parent_id: str | None, position: Any) -> None:
    siblings = sibling_ids(conn, project_id, parent_id, exclude=item_id)
    if position in (None, "last"):
        index = len(siblings)
    elif position == "first":
        index = 0
    elif isinstance(position, dict) and ("before" in position or "after" in position):
        anchor = position.get("before") or position.get("after")
        if anchor not in siblings:
            raise ValidationError(f"position anchor is not a sibling: {anchor}", field="position")
        index = siblings.index(anchor) + (0 if "before" in position else 1)
    else:
        raise ValidationError('position must be "first", "last", {"before": id} or {"after": id}', field="position")
    siblings.insert(index, item_id)
    conn.executemany("UPDATE items SET position = ? WHERE id = ?", [(i, sibling) for i, sibling in enumerate(siblings)])


def set_columns(conn: sqlite3.Connection, table: str, row_id: str, updates: dict[str, Any]) -> None:
    assignments = ", ".join(f"{column} = ?" for column in updates)
    conn.execute(f"UPDATE {table} SET {assignments} WHERE id = ?", (*updates.values(), row_id))


def optional_recurrence(op: dict, field: str = "recurrence") -> str | None:
    """A recurrence rule (api/recurrence.py), normalized, or None to clear it."""
    value = optional_text(op, field)
    if value is None:
        return None
    try:
        return recurrence.validate(value)
    except recurrence.RecurrenceError as error:
        raise ValidationError(str(error), field=field) from error


def spawn_next_occurrence(conn: sqlite3.Connection, row: sqlite3.Row, source: str, today: str, result: dict) -> None:
    """When a recurring task is finished as done, create its next occurrence right after it.

    The finished task stays as the record of this occurrence (docs/spec/task-store.md "Recurrence").
    """
    rule = row["recurrence"]
    if not rule or row["kind"] not in ACTION_KINDS:
        return
    today_date = date.fromisoformat(today)
    base = date.fromisoformat(row["due"]) if row["due"] else today_date
    due = recurrence.next_due(rule, base, today_date)
    start = None
    if row["start"] and row["due"]:
        start = (due - (date.fromisoformat(row["due"]) - date.fromisoformat(row["start"]))).isoformat()
    title = row["title"]
    if row["due"]:
        # Titles here often start with the date ("2026/11/26 ..."); carry that date forward too.
        old = row["due"].replace("-", "/")
        if title.startswith(old):
            title = due.isoformat().replace("-", "/") + title[len(old):]
    new_id = unique_id(conn, f"{row['parent_id'] or row['project_id']}-{slug_ascii(title) or 'item'}")
    conn.execute(
        """INSERT INTO items (id, project_id, parent_id, kind, status, title, priority, owner, assignee,
                              created, updated, start, due, completed, recurrence, blocked_by, source, tags, position)
           VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, 0)""",
        (
            new_id,
            row["project_id"],
            row["parent_id"],
            row["kind"],
            title,
            row["priority"],
            row["owner"],
            row["assignee"],
            today,
            today,
            start,
            due.isoformat(),
            rule,
            source,
            row["tags"],
        ),
    )
    place_item(conn, new_id, row["project_id"], row["parent_id"], {"after": row["id"]})
    result["created"].append(new_id)
