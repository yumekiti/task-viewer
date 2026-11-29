import json

from conftest import InProcessApi, seed

from task_viewer import tasks
from task_viewer.tasks import ApiClient




def run(app_env, capsys, *argv):
    code = tasks.main(list(argv), client=InProcessApi(app_env["client"]))
    out = capsys.readouterr().out
    return code, (json.loads(out) if "--json" in argv and out.strip() else out)


def test_add_with_project_and_list(app_env, capsys):
    seed(app_env["store"])
    code, result = run(app_env, capsys, "add", "Order cables", "--project", "switch-replacement", "--due", "2026-12-01", "--json")
    assert code == 0 and result["created"] == ["switch-replacement-order-cables"]
    code, listed = run(app_env, capsys, "list", "--json")
    assert [item["id"] for item in listed["items"]] == ["switch-install", "switch-replacement-order-cables"]
    assert listed["revision"] == 2


def test_add_in_context_uses_focused_item_as_parent(app_env, capsys):
    seed(app_env["store"])
    app_env["set_context"](projectId="switch-replacement", itemId="switch-install", scope="item-subtree")
    code, result = run(app_env, capsys, "add", "閾値を変更した", "--in-context", "--kind", "note", "--json")
    assert code == 0
    item = next(item for item in app_env["store"].export()["items"] if item["id"] == result["created"][0])
    assert item["parent"] == "switch-install" and item["kind"] == "note"


def test_add_in_context_with_project_scope_goes_to_project_root(app_env, capsys):
    seed(app_env["store"])
    app_env["set_context"](projectId="switch-replacement", itemId="switch-install", scope="project")
    code, result = run(app_env, capsys, "add", "New task", "--in-context", "--json")
    assert code == 0
    item = next(item for item in app_env["store"].export()["items"] if item["id"] == result["created"][0])
    assert item["parent"] is None


def test_add_in_context_without_focus_fails_instead_of_guessing(app_env, capsys):
    seed(app_env["store"])
    code, result = run(app_env, capsys, "add", "Orphan", "--in-context", "--json")
    assert code == tasks.EXIT_VALIDATION
    assert len(app_env["store"].export()["items"]) == 1


def test_done_with_stale_base_revision_exits_3(app_env, capsys):
    seed(app_env["store"])
    run(app_env, capsys, "update", "switch-install", "--due", "2026-12-10")
    code, result = run(app_env, capsys, "done", "switch-install", "--base-revision", "1", "--json")
    assert code == tasks.EXIT_CONFLICT and result["revision"] == 2


def test_write_without_base_revision_retries_a_race(app_env, capsys):
    seed(app_env["store"])
    api = InProcessApi(app_env["client"])
    original_get = api.get_tasks
    calls = {"count": 0}

    def racing_get_tasks():
        data = original_get()
        calls["count"] += 1
        if calls["count"] == 1:
            # Another writer lands between our read and our write.
            app_env["store"].apply([{"op": "update_item", "id": "switch-install", "priority": "high"}], base_revision=data["revision"], source="other")
        return data

    api.get_tasks = racing_get_tasks
    assert tasks.main(["done", "switch-install"], client=api) == 0
    capsys.readouterr()
    assert app_env["store"].export()["items"][0]["status"] == "done"


def test_done_then_show(app_env, capsys):
    seed(app_env["store"])
    assert run(app_env, capsys, "done", "switch-install")[0] == 0
    code, shown = run(app_env, capsys, "show", "switch-install", "--json")
    assert shown["item"]["status"] == "done" and shown["item"]["completed"] == "2026-11-29"


def test_update_none_clears_value(app_env, capsys):
    seed(app_env["store"])
    run(app_env, capsys, "update", "switch-install", "--due", "2026-12-10")
    run(app_env, capsys, "update", "switch-install", "--due", "none")
    assert app_env["store"].export()["items"][0]["due"] is None


def test_validation_error_exits_1(app_env, capsys):
    seed(app_env["store"])
    code, result = run(app_env, capsys, "update", "switch-install", "--due", "12/10", "--json")
    assert code == tasks.EXIT_VALIDATION and result["field"] == "due"


def test_export_to_file(app_env, capsys, tmp_path):
    seed(app_env["store"])
    output = tmp_path / "export.json"
    code, result = run(app_env, capsys, "export", "--output", str(output), "--json")
    assert code == 0 and result == {"revision": 1, "output": str(output)}
    assert json.loads(output.read_text(encoding="utf-8"))["items"][0]["id"] == "switch-install"


def test_unreachable_server_exits_4(capsys):
    code = tasks.main(["list"], client=ApiClient("http://127.0.0.1:9"))
    assert code == tasks.EXIT_UNREACHABLE
    assert "docker compose up -d task-viewer" in capsys.readouterr().err


def test_add_requires_target(app_env, capsys):
    seed(app_env["store"])
    assert run(app_env, capsys, "add", "No target")[0] == tasks.EXIT_USAGE


def test_add_in_context_with_several_selections_refuses(app_env, capsys):
    seed(app_env["store"])
    app_env["set_context"](
        selections=[
            {"projectId": "switch-replacement", "itemId": "switch-install"},
            {"projectId": "switch-replacement", "itemId": ""},
        ],
        scope="item",
    )
    code, result = run(app_env, capsys, "add", "Ambiguous", "--in-context", "--json")
    assert code == tasks.EXIT_VALIDATION and result["error"] == "ambiguous_context"
    assert len(result["selections"]) == 2
    assert len(app_env["store"].export()["items"]) == 1


def test_list_shows_non_default_status(app_env, capsys):
    seed(app_env["store"])
    run(app_env, capsys, "update", "switch-install", "--status", "doing")
    code, out = run(app_env, capsys, "list")
    assert code == 0 and "[doing]" in out


def test_add_project_creates_a_missing_workspace(app_env, capsys):
    code, result = run(app_env, capsys, "add-project", "First project", "--workspace", "work", "--json")
    assert code == 0 and result["created"] == ["work", "first-project"]
    code, result = run(app_env, capsys, "add-project", "Second", "--workspace", "work", "--json")
    assert code == 0 and result["created"] == ["second"]


def test_update_and_delete_project_from_cli(app_env, capsys):
    seed(app_env["store"])
    code, _ = run(app_env, capsys, "update-project", "switch-replacement", "--status", "closed", "--json")
    assert code == 0 and app_env["store"].export()["projects"][0]["status"] == "closed"
    code, result = run(app_env, capsys, "delete-project", "switch-replacement", "--json")
    assert code == tasks.EXIT_VALIDATION and "has items" in result["message"]
    run(app_env, capsys, "add-project", "Spare", "--workspace", "infra")
    code, _ = run(app_env, capsys, "delete-project", "spare", "--json")
    assert code == 0 and [p["id"] for p in app_env["store"].export()["projects"]] == ["switch-replacement"]


def test_history_command_summarizes_operations(app_env, capsys):
    seed(app_env["store"])
    run(app_env, capsys, "done", "switch-install")
    run(app_env, capsys, "add", "Order cables", "--project", "switch-replacement")
    code, out = run(app_env, capsys, "history", "--limit", "2")
    lines = out.strip().splitlines()
    assert code == 0 and len(lines) == 2
    assert "cli  add_item switch-replacement title=Order cables" in lines[0]
    assert "cli  complete_item switch-install" in lines[1]


def test_backup_command_writes_into_the_backup_directory(app_env, capsys, tmp_path):
    seed(app_env["store"])
    code, result = run(app_env, capsys, "backup", "--keep", "3", "--json")
    assert code == 0 and result["revision"] == 1
    assert (tmp_path / "backups" / result["file"]).exists()
