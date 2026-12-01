from __future__ import annotations

import logging
import os
import re

from fastapi import FastAPI, Header, Request
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel

from .context_state import (
    append_context_history,
    read_context_file,
    read_context_state,
    relative_path,
    write_context_file,
    write_context_markdown,
)
from .model import projects_from_export
from .paths import (
    BACKUP_DIR,
    CONTEXT_FILE,
    CONTEXT_HISTORY_FILE,
    CONTEXT_MARKDOWN_FILE,
    DB_FILE,
    ROOT,
)
from .store import StoreError, TaskStore

app = FastAPI(title="Task Context Viewer")
logger = logging.getLogger(__name__)

# The server process is the only one that opens the task database (docs/spec/task-store.md).
store = TaskStore(DB_FILE)

ETAG_PATTERN = re.compile(r'^"rev-(\d+)"$')


def etag(revision: int) -> str:
    return f'"rev-{revision}"'


def refresh_context_snapshot() -> None:
    """Rewrite data/current-context.md after task changes so AI sessions never read a stale snapshot."""
    try:
        write_context_markdown(CONTEXT_MARKDOWN_FILE, context_state(projects_from_export(store.export()), 8))
    except OSError as error:  # the task change itself already succeeded
        logger.warning("could not refresh %s: %s", CONTEXT_MARKDOWN_FILE, error)


@app.exception_handler(StoreError)
def handle_store_error(request: Request, error: StoreError) -> JSONResponse:
    return JSONResponse(error.to_dict(), status_code=error.status_code)


class OperationsPayload(BaseModel):
    source: str = "web"
    operations: list[dict]


class SnapshotPayload(BaseModel):
    source: str = "import"
    snapshot: dict


@app.post("/api/tasks/import")
def post_task_import(payload: SnapshotPayload) -> JSONResponse:
    """Load a full snapshot into an empty database (Markdown import / export restore)."""
    result = store.load_snapshot(payload.snapshot, source=payload.source)
    refresh_context_snapshot()
    return JSONResponse(result, headers={"ETag": etag(result["revision"])})


class BackupPayload(BaseModel):
    keep: int = 10


@app.post("/api/tasks/backup")
def post_task_backup(payload: BackupPayload) -> dict:
    """Copy the database into data/backups/ without stopping the server (docs/spec/task-store.md)."""
    result = store.backup(BACKUP_DIR, keep=payload.keep)
    result["directory"] = relative_path(BACKUP_DIR, ROOT)
    return result


@app.get("/api/tasks/history")
def get_task_history(limit: int = 20, item: str | None = None) -> dict:
    """Recent task changes, newest first; ``item`` keeps only changes to that Item or Project (docs/spec/task-api.md)."""
    return {"revision": store.revision(), "entries": store.history(limit, item or None)}


@app.get("/api/revision")
def get_revision() -> dict:
    """Cheap change check for the viewer: polled to pick up edits made elsewhere (AI/CLI, other tabs)."""
    return {"revision": store.revision(), "contextUpdatedAt": read_context_file(CONTEXT_FILE)["updatedAt"]}


@app.get("/api/tasks")
def get_tasks() -> JSONResponse:
    exported = store.export()
    return JSONResponse(exported, headers={"ETag": etag(exported["revision"])})


@app.post("/api/tasks/operations")
def post_task_operations(payload: OperationsPayload, if_match: str | None = Header(default=None)) -> JSONResponse:
    if if_match is None:
        return JSONResponse(
            {"error": "precondition_required", "message": 'send If-Match: "rev-<revision>" from your last read'},
            status_code=428,
        )
    match = ETAG_PATTERN.match(if_match.strip())
    if match is None:
        current = store.revision()
        return JSONResponse(
            {"error": "conflict", "message": f'If-Match must be "rev-<revision>"; current is {current}', "revision": current},
            status_code=412,
            headers={"ETag": etag(current)},
        )
    result = store.apply(payload.operations, base_revision=int(match.group(1)), source=payload.source)
    refresh_context_snapshot()
    return JSONResponse(result, headers={"ETag": etag(result["revision"])})


class ContextPayload(BaseModel):
    """The full list of selected Projects/Items. It replaces the previous selection."""

    selections: list[dict] = []
    mode: str = ""
    scope: str = ""
    source: str = "task-viewer"


# The screen is served by the viewer service (Vite), not by this API. Old links to the API port land there.
VIEWER_URL = os.environ.get("VIEWER_URL", "http://localhost:5173/task-viewer/")


@app.get("/")
@app.get("/task-viewer/")
def root() -> RedirectResponse:
    return RedirectResponse(VIEWER_URL)


def context_state(projects: list[dict], today_limit: int) -> dict:
    return read_context_state(projects, CONTEXT_FILE, ROOT, source=relative_path(DB_FILE, ROOT), today_limit=today_limit)


@app.get("/api/task-state")
def get_task_state() -> JSONResponse:
    exported = store.export()
    projects = projects_from_export(exported)
    state = context_state(projects, 8)
    state["projects"] = projects
    # The viewer sends this revision back in If-Match when it changes tasks.
    state["revision"] = exported["revision"]
    return JSONResponse(state, headers={"ETag": etag(exported["revision"])})


@app.get("/api/context")
def get_context(today: int = 8) -> dict:
    return context_state(projects_from_export(store.export()), max(0, today))


@app.post("/api/context")
def set_context(payload: ContextPayload) -> dict:
    previous_context = read_context_file(CONTEXT_FILE)
    context = {
        "selections": payload.selections,
        "mode": payload.mode.strip() or previous_context["mode"],
        "scope": payload.scope.strip() or previous_context["scope"],
        "source": payload.source.strip() or "task-viewer",
    }
    current_context = write_context_file(CONTEXT_FILE, context)
    append_context_history(CONTEXT_HISTORY_FILE, previous_context, current_context)
    state = get_context()
    write_context_markdown(CONTEXT_MARKDOWN_FILE, state)
    return state


