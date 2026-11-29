from __future__ import annotations

import re

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .context_state import (
    append_context_history,
    read_context_file,
    read_context_state,
    write_context_file,
    write_context_markdown,
)
from .model import load_projects
from .paths import (
    CONTEXT_FILE,
    CONTEXT_HISTORY_FILE,
    CONTEXT_MARKDOWN_FILE,
    DB_FILE,
    ROOT,
    STATIC_DIR,
    TASK_FILE,
)
from .store import StoreError, TaskStore

app = FastAPI(title="Task Context Viewer")

# The server process is the only one that opens the task database (docs/spec/task-store.md).
store = TaskStore(DB_FILE)

ETAG_PATTERN = re.compile(r'^"rev-(\d+)"$')


def etag(revision: int) -> str:
    return f'"rev-{revision}"'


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
    return JSONResponse(result, headers={"ETag": etag(result["revision"])})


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
    return JSONResponse(result, headers={"ETag": etag(result["revision"])})


class ContextPayload(BaseModel):
    projectId: str = ""
    itemId: str = ""
    mode: str = ""
    scope: str = ""
    refs: list[dict] | None = None


@app.get("/")
def root() -> RedirectResponse:
    return RedirectResponse("/task-viewer/")


@app.get("/api/task-state")
def get_task_state() -> dict:
    state = read_context_state(TASK_FILE, CONTEXT_FILE, ROOT, today_limit=8)
    state["projects"] = load_projects(TASK_FILE)
    return state


@app.get("/api/task-markdown", response_class=PlainTextResponse)
def get_task_markdown() -> PlainTextResponse:
    if not TASK_FILE.is_file():
        raise HTTPException(status_code=404, detail="Task Markdown file not found")
    return PlainTextResponse(TASK_FILE.read_text(encoding="utf-8"), media_type="text/markdown; charset=utf-8")


@app.get("/api/context")
def get_context() -> dict:
    return read_context_state(TASK_FILE, CONTEXT_FILE, ROOT, today_limit=8)


@app.post("/api/context")
def set_context(payload: ContextPayload) -> dict:
    previous_context = read_context_file(CONTEXT_FILE)
    context = {
        "projectId": payload.projectId.strip(),
        "itemId": payload.itemId.strip(),
        "mode": payload.mode.strip() or previous_context["mode"],
        "scope": payload.scope.strip() or previous_context["scope"],
        "refs": payload.refs if payload.refs is not None else previous_context["refs"],
        "source": "task-viewer",
    }
    current_context = write_context_file(CONTEXT_FILE, context)
    append_context_history(CONTEXT_HISTORY_FILE, previous_context, current_context)
    state = get_context()
    write_context_markdown(CONTEXT_MARKDOWN_FILE, state)
    return state


app.mount("/task-viewer", StaticFiles(directory=STATIC_DIR, html=True), name="task-viewer")
