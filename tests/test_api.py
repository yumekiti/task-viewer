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
