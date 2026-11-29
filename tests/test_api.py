from conftest import seed


def test_get_tasks_returns_export_with_etag(app_env):
    seed(app_env["store"])
    response = app_env["client"].get("/api/tasks")
    assert response.status_code == 200
    assert response.headers["etag"] == '"rev-1"'
    assert response.json()["items"][0]["id"] == "switch-install"


def test_write_requires_if_match(app_env):
    seed(app_env["store"])
    response = app_env["client"].post("/api/tasks/operations", json={"operations": [{"op": "complete_item", "id": "switch-install"}]})
    assert response.status_code == 428


def test_write_with_current_revision_succeeds(app_env):
    seed(app_env["store"])
    response = app_env["client"].post(
        "/api/tasks/operations",
        json={"source": "web", "operations": [{"op": "complete_item", "id": "switch-install"}]},
        headers={"If-Match": '"rev-1"'},
    )
    assert response.status_code == 200
    assert response.headers["etag"] == '"rev-2"'
    assert response.json() == {"revision": 2, "created": [], "changed": ["switch-install"]}


def test_stale_if_match_is_412_with_current_revision(app_env):
    seed(app_env["store"])
    response = app_env["client"].post(
        "/api/tasks/operations",
        json={"operations": [{"op": "complete_item", "id": "switch-install"}]},
        headers={"If-Match": '"rev-0"'},
    )
    assert response.status_code == 412
    assert response.json()["revision"] == 1


def test_malformed_if_match_is_412(app_env):
    seed(app_env["store"])
    response = app_env["client"].post(
        "/api/tasks/operations",
        json={"operations": [{"op": "complete_item", "id": "switch-install"}]},
        headers={"If-Match": 'W/"rev-1"'},
    )
    assert response.status_code == 412


def test_validation_error_is_422_with_details(app_env):
    seed(app_env["store"])
    response = app_env["client"].post(
        "/api/tasks/operations",
        json={"operations": [{"op": "add_item", "project": "switch-replacement", "title": "X", "due": "tomorrow"}]},
        headers={"If-Match": '"rev-1"'},
    )
    assert response.status_code == 422
    assert response.json() == {"error": "validation", "message": "due must be YYYY-MM-DD or null", "operation": 0, "field": "due"}


def test_unknown_id_is_404(app_env):
    seed(app_env["store"])
    response = app_env["client"].post(
        "/api/tasks/operations",
        json={"operations": [{"op": "complete_item", "id": "missing"}]},
        headers={"If-Match": '"rev-1"'},
    )
    assert response.status_code == 404


def test_task_state_and_context_come_from_the_store(app_env):
    seed(app_env["store"])
    app_env["set_context"](projectId="switch-replacement", itemId="switch-install", scope="item")
    state = app_env["client"].get("/api/task-state").json()
    assert state["source"] == "data/tasks.db"
    assert [project["id"] for project in state["projects"]] == ["switch-replacement"]
    assert state["projects"][0]["items"][0]["type"] == "open"
    assert state["selections"][0]["current"]["item"]["id"] == "switch-install"
    assert state["validation"] == []


def test_context_reports_missing_item_after_store_change(app_env):
    seed(app_env["store"])
    app_env["set_context"](projectId="switch-replacement", itemId="gone", scope="item")
    state = app_env["client"].get("/api/context?today=3").json()
    assert [warning["code"] for warning in state["validation"]] == ["missing-item"]


def test_markdown_endpoint_is_gone(app_env):
    assert app_env["client"].get("/api/task-markdown").status_code == 404


def test_post_context_replaces_the_selection_list(app_env):
    seed(app_env["store"])
    app_env["store"].apply(
        [{"op": "add_item", "project": "switch-replacement", "id": "switch-order", "title": "Order switches"}],
        base_revision=1,
        source="test",
    )
    selections = [
        {"projectId": "switch-replacement", "itemId": "switch-install"},
        {"projectId": "switch-replacement", "itemId": "switch-order"},
        {"projectId": "switch-replacement", "itemId": "switch-install"},
    ]
    state = app_env["client"].post("/api/context", json={"selections": selections}).json()
    assert state["context"]["version"] == 2
    assert [entry["itemId"] for entry in state["context"]["selections"]] == ["switch-install", "switch-order"]
    assert [entry["current"]["item"]["id"] for entry in state["selections"]] == ["switch-install", "switch-order"]
    cleared = app_env["client"].post("/api/context", json={"selections": []}).json()
    assert cleared["context"]["selections"] == [] and cleared["selections"] == []


def test_version_1_context_file_is_read_as_selections(app_env):
    seed(app_env["store"])
    app_env["set_context"](
        projectId="switch-replacement",
        itemId="switch-install",
        refs=[{"projectId": "switch-replacement", "itemId": ""}, {"projectId": "switch-replacement", "itemId": "switch-install"}],
    )
    state = app_env["client"].get("/api/context").json()
    assert state["context"]["selections"] == [
        {"projectId": "switch-replacement", "itemId": "switch-install"},
        {"projectId": "switch-replacement", "itemId": ""},
    ]


def test_task_state_includes_revision_for_viewer_writes(app_env):
    seed(app_env["store"])
    response = app_env["client"].get("/api/task-state")
    assert response.json()["revision"] == 1
    assert response.headers["etag"] == '"rev-1"'


def test_viewer_complete_and_reopen_round_trip(app_env):
    seed(app_env["store"])
    client = app_env["client"]
    done = client.post(
        "/api/tasks/operations",
        json={"source": "web", "operations": [{"op": "complete_item", "id": "switch-install"}]},
        headers={"If-Match": '"rev-1"'},
    )
    assert done.status_code == 200
    state = client.get("/api/task-state").json()
    assert state["projects"][0]["items"][0]["type"] == "done" and state["revision"] == 2
    reopened = client.post(
        "/api/tasks/operations",
        json={"source": "web", "operations": [{"op": "reopen_item", "id": "switch-install"}]},
        headers={"If-Match": '"rev-2"'},
    )
    assert reopened.status_code == 200
    item = app_env["store"].export()["items"][0]
    assert item["status"] == "open" and item["completed"] is None and item["source"] == "test"


def test_add_target_follows_the_single_selection(app_env):
    seed(app_env["store"])
    client = app_env["client"]
    app_env["set_context"](selections=[{"projectId": "switch-replacement", "itemId": "switch-install"}], scope="item-subtree")
    target = client.get("/api/context").json()["addTarget"]
    assert target == {
        "ok": True,
        "projectId": "switch-replacement",
        "parentId": "switch-install",
        "projectTitle": "Switch replacement",
        "parentTitle": "Install switches",
    }
    app_env["set_context"](selections=[{"projectId": "switch-replacement", "itemId": "switch-install"}], scope="project")
    assert client.get("/api/context").json()["addTarget"]["parentId"] is None


def test_add_target_refuses_instead_of_guessing(app_env):
    seed(app_env["store"])
    client = app_env["client"]
    app_env["set_context"](selections=[])
    assert client.get("/api/context").json()["addTarget"]["reason"] == "none"
    app_env["set_context"](selections=[{"projectId": "switch-replacement", "itemId": ""}, {"projectId": "switch-replacement", "itemId": "switch-install"}])
    assert client.get("/api/task-state").json()["addTarget"]["reason"] == "ambiguous"
    app_env["set_context"](selections=[{"projectId": "switch-replacement", "itemId": "gone"}])
    assert client.get("/api/context").json()["addTarget"]["reason"] == "missing"


def test_tree_items_carry_kind_status_and_completed(app_env):
    seed(app_env["store"])
    app_env["store"].apply([{"op": "update_item", "id": "switch-install", "status": "doing"}], base_revision=1, source="test")
    item = app_env["client"].get("/api/task-state").json()["projects"][0]["items"][0]
    assert item["type"] == "open" and item["kind"] == "task" and item["status"] == "doing" and item["completed"] == ""


def test_revision_endpoint_tracks_task_and_context_changes(app_env):
    seed(app_env["store"])
    client = app_env["client"]
    first = client.get("/api/revision").json()
    assert first["revision"] == 1
    app_env["store"].apply([{"op": "complete_item", "id": "switch-install"}], base_revision=1, source="cli")
    assert client.get("/api/revision").json()["revision"] == 2
    client.post("/api/context", json={"selections": [{"projectId": "switch-replacement", "itemId": ""}]})
    assert client.get("/api/revision").json()["contextUpdatedAt"] != first["contextUpdatedAt"]


def test_task_changes_rewrite_the_context_snapshot(app_env, tmp_path):
    seed(app_env["store"])
    client = app_env["client"]
    client.post("/api/context", json={"selections": [{"projectId": "switch-replacement", "itemId": "switch-install"}]})
    snapshot = tmp_path / "current-context.md"
    assert "`open` Install switches" in snapshot.read_text(encoding="utf-8")
    client.post(
        "/api/tasks/operations",
        json={"source": "cli", "operations": [{"op": "complete_item", "id": "switch-install"}]},
        headers={"If-Match": '"rev-1"'},
    )
    assert "`done` Install switches" in snapshot.read_text(encoding="utf-8")


def test_failed_task_write_leaves_the_snapshot_alone(app_env, tmp_path):
    seed(app_env["store"])
    client = app_env["client"]
    client.post("/api/context", json={"selections": [{"projectId": "switch-replacement", "itemId": "switch-install"}]})
    snapshot = tmp_path / "current-context.md"
    before = snapshot.read_text(encoding="utf-8")
    client.post(
        "/api/tasks/operations",
        json={"operations": [{"op": "complete_item", "id": "switch-install"}]},
        headers={"If-Match": '"rev-0"'},
    )
    assert snapshot.read_text(encoding="utf-8") == before


def test_tree_projects_carry_status_and_period(app_env):
    seed(app_env["store"])
    app_env["store"].apply([{"op": "update_project", "id": "switch-replacement", "status": "closed", "period": "2026h2"}], base_revision=1, source="test")
    project = app_env["client"].get("/api/task-state").json()["projects"][0]
    assert project["status"] == "closed" and project["period"] == "2026h2"


def test_history_lists_changes_newest_first(app_env):
    seed(app_env["store"])
    app_env["store"].apply([{"op": "complete_item", "id": "switch-install"}], base_revision=1, source="cli")
    history = app_env["client"].get("/api/tasks/history?limit=5").json()
    assert history["revision"] == 2
    assert [(entry["revision"], entry["source"]) for entry in history["entries"]] == [(2, "cli"), (1, "test")]
    assert history["entries"][0]["operations"] == [{"op": "complete_item", "id": "switch-install"}]
    assert len(app_env["client"].get("/api/tasks/history?limit=1").json()["entries"]) == 1
