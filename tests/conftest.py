import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from task_viewer import api
from task_viewer.store import TaskStore

SAMPLE_MARKDOWN = Path(__file__).resolve().parent.parent / "data" / "samples" / "2026h2.example.md"
TODAY = "2026-11-29"


@pytest.fixture
def app_env(tmp_path, monkeypatch):
    """Point the API at a temporary database and context file."""
    store = TaskStore(tmp_path / "tasks.db", clock=lambda: TODAY, now=lambda: f"{TODAY}T10:00:00+09:00")
    context_file = tmp_path / "current-context.json"
    monkeypatch.setattr(api, "store", store)
    monkeypatch.setattr(api, "TASK_FILE", SAMPLE_MARKDOWN)
    monkeypatch.setattr(api, "CONTEXT_FILE", context_file)
    monkeypatch.setattr(api, "CONTEXT_MARKDOWN_FILE", tmp_path / "current-context.md")
    monkeypatch.setattr(api, "CONTEXT_HISTORY_FILE", tmp_path / "context-history.jsonl")

    def set_context(**context):
        context_file.write_text(json.dumps(context), encoding="utf-8")

    yield {"store": store, "client": TestClient(api.app), "set_context": set_context}
    store.close()


def seed(store):
    store.apply(
        [
            {"op": "add_workspace", "id": "infra", "label": "infra"},
            {"op": "add_project", "workspace": "infra", "id": "switch-replacement", "title": "Switch replacement"},
            {"op": "add_item", "project": "switch-replacement", "id": "switch-install", "title": "Install switches"},
        ],
        base_revision=0,
        source="test",
    )
