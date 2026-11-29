from __future__ import annotations

from fastapi import FastAPI, HTTPException
from fastapi.responses import PlainTextResponse, RedirectResponse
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
    ROOT,
    STATIC_DIR,
    TASK_FILE,
)

app = FastAPI(title="Task Context Viewer")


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
