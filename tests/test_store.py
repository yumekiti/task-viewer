import json
import sqlite3

import pytest

from task_viewer.store import ConflictError, NotFoundError, TaskStore, ValidationError

TODAY = "2026-11-29"


@pytest.fixture
def store(tmp_path):
    task_store = TaskStore(tmp_path / "tasks.db", clock=lambda: TODAY, now=lambda: f"{TODAY}T10:00:00+09:00")
    yield task_store
    task_store.close()


def seed(store):
    return store.apply(
        [
            {"op": "add_workspace", "id": "infra", "label": "infra"},
            {"op": "add_project", "workspace": "infra", "id": "switch", "title": "Switch replacement", "period": "2026h2"},
            {"op": "add_item", "project": "switch", "id": "order", "title": "Order switches"},
            {"op": "add_item", "project": "switch", "id": "install", "title": "Install switches", "due": "2026-12-10"},
            {"op": "add_item", "project": "switch", "id": "review", "parent": "install", "title": "Review procedure"},
        ],
        base_revision=0,
        source="test",
    )


def items_by_id(store):
    return {item["id"]: item for item in store.export()["items"]}


def test_new_database_starts_empty_at_revision_zero(store):
    exported = store.export()
    assert exported["revision"] == 0
    assert exported["schemaVersion"] == 1
    assert exported["projects"] == [] and exported["items"] == []
    assert store.is_empty()


def test_apply_creates_rows_and_bumps_revision(store):
    result = seed(store)
    assert result["revision"] == 1
    assert result["created"] == ["infra", "switch", "order", "install", "review"]
    exported = store.export()
    assert exported["projects"][0]["period"] == "2026h2"
    item = items_by_id(store)["install"]
    assert item["kind"] == "task" and item["status"] == "open"
    assert item["created"] == TODAY and item["updated"] == TODAY
    assert item["due"] == "2026-12-10"
    assert item["source"] == "test"


def test_export_orders_items_depth_first(store):
    seed(store)
    assert [item["id"] for item in store.export()["items"]] == ["order", "install", "review"]


def test_stale_revision_is_rejected(store):
    seed(store)
    with pytest.raises(ConflictError) as error:
        store.apply([{"op": "complete_item", "id": "order"}], base_revision=0, source="test")
    assert error.value.current_revision == 1
    assert items_by_id(store)["order"]["status"] == "open"


def test_failed_operation_rolls_back_the_whole_batch(store):
    seed(store)
    with pytest.raises(ValidationError) as error:
        store.apply(
            [
                {"op": "complete_item", "id": "order"},
                {"op": "add_item", "project": "switch", "title": "Bad", "due": "12/10"},
            ],
            base_revision=1,
            source="test",
        )
    assert error.value.operation == 1
    assert error.value.field == "due"
    assert items_by_id(store)["order"]["status"] == "open"
    assert store.revision() == 1


def test_complete_and_reopen_follow_update_rules(store):
    seed(store)
    store.apply([{"op": "update_item", "id": "install", "blockedBy": "vendor"}], base_revision=1, source="test")
    store.apply([{"op": "complete_item", "id": "install"}], base_revision=2, source="test")
    item = items_by_id(store)["install"]
    assert item["status"] == "done" and item["completed"] == TODAY and item["blockedBy"] is None
    store.apply([{"op": "reopen_item", "id": "install"}], base_revision=3, source="test")
    item = items_by_id(store)["install"]
    assert item["status"] == "open" and item["completed"] is None


def test_update_item_status_done_records_completion(store):
    seed(store)
    store.apply([{"op": "update_item", "id": "order", "status": "done"}], base_revision=1, source="test")
    assert items_by_id(store)["order"]["completed"] == TODAY


def test_notes_cannot_be_completed(store):
    seed(store)
    store.apply([{"op": "add_item", "project": "switch", "id": "memo", "kind": "note", "title": "Memo"}], base_revision=1, source="test")
    assert items_by_id(store)["memo"]["status"] == "context"
    with pytest.raises(ValidationError):
        store.apply([{"op": "complete_item", "id": "memo"}], base_revision=2, source="test")


def test_status_must_match_kind(store):
    seed(store)
    with pytest.raises(ValidationError) as error:
        store.apply([{"op": "add_item", "project": "switch", "title": "Memo", "kind": "note", "status": "open"}], base_revision=1, source="test")
    assert error.value.field == "status"


def test_parent_must_be_in_same_project(store):
    seed(store)
    store.apply([{"op": "add_project", "workspace": "infra", "id": "other", "title": "Other"}], base_revision=1, source="test")
    with pytest.raises(ValidationError):
        store.apply([{"op": "add_item", "project": "other", "parent": "install", "title": "X"}], base_revision=2, source="test")


def test_unknown_ids_are_not_found(store):
    seed(store)
    with pytest.raises(NotFoundError):
        store.apply([{"op": "complete_item", "id": "missing"}], base_revision=1, source="test")


def test_generated_ids_are_ascii_and_unique(store):
    seed(store)
    result = store.apply(
        [
            {"op": "add_item", "project": "switch", "parent": "install", "kind": "note", "title": "閾値を変更した"},
            {"op": "add_item", "project": "switch", "parent": "install", "kind": "note", "title": "もう一つのメモ"},
            {"op": "add_item", "project": "switch", "title": "Order switches"},
        ],
        base_revision=1,
        source="test",
    )
    assert result["created"] == ["install-note", "install-note-2", "switch-order-switches"]


def test_explicit_duplicate_id_is_rejected(store):
    seed(store)
    with pytest.raises(ValidationError):
        store.apply([{"op": "add_item", "project": "switch", "id": "switch", "title": "Clash"}], base_revision=1, source="test")


def test_move_rejects_cycles(store):
    seed(store)
    with pytest.raises(ValidationError):
        store.apply([{"op": "move_item", "id": "install", "parent": "review"}], base_revision=1, source="test")


def test_move_to_other_project_takes_descendants_and_goes_to_root(store):
    seed(store)
    store.apply([{"op": "add_project", "workspace": "infra", "id": "other", "title": "Other"}], base_revision=1, source="test")
    store.apply([{"op": "move_item", "id": "install", "project": "other"}], base_revision=2, source="test")
    items = items_by_id(store)
    assert items["install"]["project"] == "other" and items["install"]["parent"] is None
    assert items["review"]["project"] == "other" and items["review"]["parent"] == "install"


def test_positions_before_after_first(store):
    seed(store)
    store.apply([{"op": "add_item", "project": "switch", "id": "plan", "title": "Plan", "position": "first"}], base_revision=1, source="test")
    store.apply([{"op": "move_item", "id": "order", "position": {"after": "install"}}], base_revision=2, source="test")
    roots = [item["id"] for item in store.export()["items"] if item["parent"] is None]
    assert roots == ["plan", "install", "order"]


def test_delete_with_children_is_rejected(store):
    seed(store)
    with pytest.raises(ValidationError):
        store.apply([{"op": "delete_item", "id": "install"}], base_revision=1, source="test")
    store.apply([{"op": "delete_item", "id": "review"}], base_revision=1, source="test")
    assert "review" not in items_by_id(store)


def test_project_close_is_manual_and_dated(store):
    seed(store)
    store.apply([{"op": "complete_item", "id": "order"}, {"op": "complete_item", "id": "install"}], base_revision=1, source="test")
    assert store.export()["projects"][0]["status"] == "active"
    store.apply([{"op": "update_project", "id": "switch", "status": "closed"}], base_revision=2, source="test")
    assert store.export()["projects"][0]["closed"] == TODAY
    store.apply([{"op": "update_project", "id": "switch", "status": "active"}], base_revision=3, source="test")
    assert store.export()["projects"][0]["closed"] is None


def test_history_records_each_write(store, tmp_path):
    seed(store)
    store.apply([{"op": "complete_item", "id": "order"}], base_revision=1, source="cli")
    store.close()
    conn = sqlite3.connect(tmp_path / "tasks.db")
    rows = conn.execute("SELECT revision, source, operations FROM history ORDER BY id").fetchall()
    conn.close()
    assert [(row[0], row[1]) for row in rows] == [(1, "test"), (2, "cli")]
    assert json.loads(rows[1][2]) == [{"op": "complete_item", "id": "order"}]


def test_data_persists_across_reopen(tmp_path):
    first = TaskStore(tmp_path / "tasks.db", clock=lambda: TODAY)
    seed(first)
    first.close()
    second = TaskStore(tmp_path / "tasks.db", clock=lambda: TODAY)
    assert second.revision() == 1
    assert len(second.export()["items"]) == 3
    second.close()


def test_doing_is_an_open_action_status(store):
    seed(store)
    store.apply([{"op": "update_item", "id": "install", "status": "doing"}], base_revision=1, source="test")
    item = items_by_id(store)["install"]
    assert item["status"] == "doing" and item["completed"] is None


def test_board_style_status_moves_keep_completion_consistent(store):
    seed(store)
    store.apply([{"op": "update_item", "id": "install", "status": "done"}], base_revision=1, source="web")
    assert items_by_id(store)["install"]["completed"] == TODAY
    store.apply([{"op": "update_item", "id": "install", "status": "verify"}], base_revision=2, source="web")
    item = items_by_id(store)["install"]
    assert item["status"] == "verify" and item["completed"] is None


def test_deleted_item_can_be_restored_in_place(store):
    seed(store)
    store.apply([{"op": "delete_item", "id": "order"}], base_revision=1, source="web")
    store.apply(
        [{"op": "add_item", "project": "switch", "id": "order", "title": "Order switches", "kind": "task", "status": "open", "position": "first"}],
        base_revision=2,
        source="web",
    )
    roots = [item["id"] for item in store.export()["items"] if item["parent"] is None]
    assert roots == ["order", "install"]


def test_delete_project_only_when_empty(store):
    seed(store)
    with pytest.raises(ValidationError):
        store.apply([{"op": "delete_project", "id": "switch"}], base_revision=1, source="web")
    store.apply([{"op": "add_project", "workspace": "infra", "id": "spare", "title": "Spare"}], base_revision=1, source="web")
    store.apply([{"op": "delete_project", "id": "spare"}], base_revision=2, source="web")
    assert [project["id"] for project in store.export()["projects"]] == ["switch"]
    with pytest.raises(NotFoundError):
        store.apply([{"op": "delete_project", "id": "spare"}], base_revision=3, source="web")


def test_backup_copies_the_live_database_and_prunes_old_copies(store, tmp_path):
    seed(store)
    backup_dir = tmp_path / "backups"
    first = store.backup(backup_dir, keep=2)
    copy = sqlite3.connect(backup_dir / first["file"])
    assert copy.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    assert copy.execute("SELECT COUNT(*) FROM items").fetchone()[0] == 3
    copy.close()
    store.backup(backup_dir, keep=2)
    third = store.backup(backup_dir, keep=2)
    assert len(list(backup_dir.glob("tasks-*.db"))) == 2
    assert third["removed"] == [first["file"]] and third["revision"] == 1
