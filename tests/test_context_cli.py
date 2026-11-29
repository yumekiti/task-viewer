from conftest import InProcessApi, seed

from task_viewer import context


def test_prompt_shows_selected_item_from_store(app_env, capsys):
    seed(app_env["store"])
    app_env["set_context"](projectId="switch-replacement", itemId="switch-install", scope="item")
    assert context.main(["--prompt"], client=InProcessApi(app_env["client"])) == 0
    out = capsys.readouterr().out
    assert "switch-install" in out and "data/tasks.db" in out


def test_validate_fails_for_missing_item(app_env, capsys):
    seed(app_env["store"])
    app_env["set_context"](projectId="switch-replacement", itemId="gone", scope="item")
    assert context.main(["--validate"], client=InProcessApi(app_env["client"])) == 1
    assert "missing-item" in capsys.readouterr().out


def test_unreachable_server_exits_4(capsys):
    from task_viewer.tasks import ApiClient

    assert context.main(["--prompt"], client=ApiClient("http://127.0.0.1:9")) == 4


def test_prompt_lists_every_selection(app_env, capsys):
    seed(app_env["store"])
    app_env["set_context"](
        selections=[
            {"projectId": "switch-replacement", "itemId": "switch-install"},
            {"projectId": "switch-replacement", "itemId": ""},
        ]
    )
    assert context.main(["--prompt"], client=InProcessApi(app_env["client"])) == 0
    out = capsys.readouterr().out
    assert "Selected 1:" in out and "Selected 2:" in out and "project scope" in out


def test_prompt_names_statuses_other_than_open(app_env, capsys):
    seed(app_env["store"])
    app_env["store"].apply([{"op": "update_item", "id": "switch-install", "status": "blocked"}], base_revision=1, source="test")
    app_env["set_context"](selections=[{"projectId": "switch-replacement", "itemId": "switch-install"}])
    assert context.main(["--prompt"], client=InProcessApi(app_env["client"])) == 0
    out = capsys.readouterr().out
    assert "[blocked] Install switches" in out and "[open] Install switches" not in out
