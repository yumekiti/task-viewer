import pytest
from conftest import SAMPLE_MARKDOWN, InProcessApi, seed

from task_viewer import import_markdown
from task_viewer.import_markdown import build_snapshot, compare_structure, parse_meta_tables
from task_viewer.model import parse_markdown
from task_viewer.store import ValidationError

SAMPLE_META = SAMPLE_MARKDOWN.with_name("2026h2.example.meta.md")

JAPANESE_MARKDOWN = """# Tasks

## TODO

### corp-nw

#### 福岡停電対応

<!-- project:hkt-power -->

Related: [計画書](/pages/plan)

<!-- item:hkt-trip -->
- [x] 2026/11/02 出張申請をあげる
  - Note: 法定点検に合わせて確認する。
- [ ] 現地対応
  - [作業ログ](https://example.com/log)
- Note: プロジェクト全体のメモ
"""

JAPANESE_META = """# Meta

## Projects

| id | workspace | title | status | owner | created | updated | closed | routing keywords |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| hkt-power | corp-nw | 福岡停電対応 | waiting | unknown | 2026-10-01 | unknown | unknown | 福岡, 停電 |

## Action Required Items

| id | project | kind | status | priority | owner | assignee | created | updated | start | due | completed | recurrence | blocked_by | parent | source | action_required | tags | title |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| hkt-trip | hkt-power | task | done | high | unknown | unknown | unknown | unknown | unknown | 2026-11-02 | unknown | none | none | hkt-power | markdown | no | 出張 | 出張申請をあげる |

## Relationships

| child | relation | parent | note |
| --- | --- | --- | --- |
| x | related-to | y | not an item table |
"""


def test_parse_meta_tables_reads_first_table_per_section():
    tables = parse_meta_tables(JAPANESE_META)
    assert [row["id"] for row in tables["Projects"]] == ["hkt-power"]
    assert tables["Action Required Items"][0]["priority"] == "high"
    assert tables["Relationships"][0]["child"] == "x"


def test_sample_snapshot_matches_current_parser():
    markdown = SAMPLE_MARKDOWN.read_text(encoding="utf-8")
    snapshot, report = build_snapshot(markdown, SAMPLE_META.read_text(encoding="utf-8"), "2026h2")
    assert compare_structure(parse_markdown(markdown), snapshot) == []
    assert report["remapped"] == []


def test_japanese_generated_ids_are_renamed_and_meta_is_applied():
    snapshot, report = build_snapshot(JAPANESE_MARKDOWN, JAPANESE_META, "2026h2")
    items = {item["id"]: item for item in snapshot["items"]}
    assert list(items) == ["hkt-trip", "hkt-trip-note", "hkt-power-task", "hkt-power-task-note", "hkt-power-note"]
    assert {entry["to"] for entry in report["remapped"]} == {"hkt-trip-note", "hkt-power-task", "hkt-power-task-note", "hkt-power-note"}
    trip = items["hkt-trip"]
    assert trip["status"] == "done" and trip["priority"] == "high" and trip["due"] == "2026-11-02"
    assert trip["completed"] is None  # unknown in meta: not invented
    assert trip["tags"] == ["出張"]
    assert items["hkt-power-task-note"]["kind"] == "link"
    assert items["hkt-power-note"]["parent"] is None
    project = snapshot["projects"][0]
    assert project["status"] == "waiting" and project["created"] == "2026-10-01" and project["period"] == "2026h2"
    assert project["keywords"] == ["福岡", "停電"]
    assert project["links"] == [{"title": "計画書", "url": "/pages/plan"}]
    assert compare_structure(parse_markdown(JAPANESE_MARKDOWN), snapshot) == []


def test_snapshot_loads_into_empty_store_only(app_env):
    snapshot, _ = build_snapshot(JAPANESE_MARKDOWN, JAPANESE_META, "2026h2")
    result = app_env["store"].load_snapshot(snapshot, source="import")
    assert result == {"revision": 1, "workspaces": 1, "projects": 1, "items": 5}
    with pytest.raises(ValidationError):
        app_env["store"].load_snapshot(snapshot, source="import")


def test_invalid_snapshot_is_rolled_back(app_env):
    snapshot, _ = build_snapshot(JAPANESE_MARKDOWN, JAPANESE_META, "2026h2")
    snapshot["items"][1]["parent"] = "missing"
    with pytest.raises(ValidationError):
        app_env["store"].load_snapshot(snapshot, source="import")
    assert app_env["store"].is_empty() and app_env["store"].revision() == 0


def test_main_imports_through_api_and_verifies(app_env, tmp_path, capsys):
    task_file = tmp_path / "2026h2.md"
    task_file.write_text(JAPANESE_MARKDOWN, encoding="utf-8")
    (tmp_path / "2026h2.meta.md").write_text(JAPANESE_META, encoding="utf-8")
    code = import_markdown.main(["--task-file", str(task_file)], client=InProcessApi(app_env["client"]))
    out = capsys.readouterr().out
    assert code == 0, out
    assert "verified" in out
    assert len(app_env["store"].export()["items"]) == 5


def test_main_refuses_when_database_has_data(app_env, tmp_path, capsys):
    seed(app_env["store"])
    task_file = tmp_path / "2026h2.md"
    task_file.write_text(JAPANESE_MARKDOWN, encoding="utf-8")
    code = import_markdown.main(["--task-file", str(task_file)], client=InProcessApi(app_env["client"]))
    assert code == 1
    assert "already has projects" in capsys.readouterr().err


def test_dry_run_does_not_import(app_env, tmp_path, capsys):
    task_file = tmp_path / "2026h2.md"
    task_file.write_text(JAPANESE_MARKDOWN, encoding="utf-8")
    assert import_markdown.main(["--task-file", str(task_file), "--dry-run"], client=InProcessApi(app_env["client"])) == 0
    assert app_env["store"].is_empty()


def test_import_carries_selected_context_over_to_renamed_ids(app_env, tmp_path, capsys, monkeypatch):
    task_file = tmp_path / "2026h2.md"
    task_file.write_text(JAPANESE_MARKDOWN, encoding="utf-8")
    old_note_id = parse_markdown(JAPANESE_MARKDOWN)[0]["items"][0]["children"][0]["id"]
    app_env["set_context"](projectId="hkt-power", itemId=old_note_id, scope="item", refs=[{"projectId": "hkt-power", "itemId": old_note_id}])
    monkeypatch.setattr(import_markdown, "CONTEXT_FILE", tmp_path / "current-context.json")
    assert import_markdown.main(["--task-file", str(task_file)], client=InProcessApi(app_env["client"])) == 0
    assert "carried the selected context over" in capsys.readouterr().out
    state = app_env["client"].get("/api/context").json()
    assert state["context"]["itemId"] == "hkt-trip-note"
    assert state["context"]["refs"] == [{"projectId": "hkt-power", "itemId": "hkt-trip-note"}]
    assert state["validation"] == []
