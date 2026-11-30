"""End-to-end checks of the main viewer flows (docs/spec/board.md, editing.md, current-context.md)."""

import re
import time

from playwright.sync_api import expect


def open_viewer(page, server, view="tasks"):
    page.goto(f"{server.viewer_url}/task-viewer/#{view}")
    page.wait_for_selector("#projectRoot section, #boardRoot section", timeout=5000)


def wait_until(check, timeout=5.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if check():
            return True
        time.sleep(0.1)
    return check()


def test_tree_loads_without_errors(page, server):
    open_viewer(page, server)
    expect(page.get_by_role("heading", name="Network switch replacement")).to_be_visible()
    expect(page.get_by_role("tab", name="Tasks")).to_have_attribute("aria-selected", "true")
    assert page.errors == []


def test_board_tab_shows_five_columns(page, server):
    open_viewer(page, server)
    page.get_by_role("tab", name="看板").click()
    expect(page).to_have_url(re.compile(r"#board$"))
    headings = page.locator("#boardRoot .board-column h3")
    expect(headings).to_have_count(5)
    expect(page.locator('#boardRoot .board-column[data-column="open"] .board-card')).not_to_have_count(0)
    assert page.errors == []


def test_selection_checkbox_reaches_the_context(page, server):
    open_viewer(page, server)
    page.locator('#projectRoot .context-select[data-item-id="monitoring-alerts"]').check()
    expect(page.locator("#selectionSummary")).to_contain_text("AIに伝える: 1件")
    expected = [{"projectId": "monitoring", "itemId": "monitoring-alerts"}]
    assert wait_until(lambda: server.get("/api/context")["context"]["selections"] == expected)


def test_complete_and_undo(page, server):
    open_viewer(page, server)
    page.locator("#projectRoot").get_by_role("button", name="完了にする: Tune alert thresholds").click()
    expect(page.locator("#statusMessage")).to_contain_text("完了にしました")
    assert server.item("monitoring-alerts")["status"] == "done"
    page.locator("#undoStatus").click()
    expect(page.locator("#statusMessage")).to_contain_text("未完了に戻しました")
    assert server.item("monitoring-alerts")["status"] == "open"


def test_board_move_select_changes_status(page, server):
    open_viewer(page, server, "board")
    page.get_by_label("移動先: Tune alert thresholds").select_option("doing")
    expect(page.locator('#boardRoot .board-column[data-column="doing"] .board-card[data-item-id="monitoring-alerts"]')).to_be_visible()
    assert server.item("monitoring-alerts")["status"] == "doing"


def test_edit_title_and_delete_with_undo(page, server):
    open_viewer(page, server)
    page.locator("#projectRoot").get_by_role("button", name="編集: Tune alert thresholds").click()
    page.locator("#editTitle").fill("Tune alert thresholds v2")
    page.locator('#editForm button[type="submit"]').click()
    expect(page.locator("#statusMessage")).to_contain_text("更新しました")
    assert server.item("monitoring-alerts")["title"] == "Tune alert thresholds v2"

    page.locator("#projectRoot").get_by_role("button", name=re.compile("^編集: .*Submit year-end paperwork")).click()
    page.locator("#editDelete").click()
    expect(page.locator("#statusMessage")).to_contain_text("削除しました")
    page.locator("#undoStatus").click()
    expect(page.locator("#statusMessage")).to_contain_text("元に戻しました")
    assert server.item("year-end-submit")["due"] == "2026-12-20"


def test_add_here_creates_a_child(page, server):
    open_viewer(page, server)
    page.locator('#projectRoot .context-select[data-item-id="monitoring-alerts"]').check()
    page.locator("#openAddForm").click()
    page.locator("#addTitle").fill("Raise threshold to 90%")
    page.locator("#addTitle").press("Enter")
    expect(page.locator("#statusMessage")).to_contain_text("追加しました")
    added = [item for item in server.get("/api/tasks")["items"] if item["title"] == "Raise threshold to 90%"]
    assert len(added) == 1 and added[0]["parent"] == "monitoring-alerts"


def test_changes_made_elsewhere_appear_automatically(page, server):
    open_viewer(page, server, "board")
    server.operate([{"op": "update_item", "id": "monitoring-alerts", "status": "verify"}])
    expect(page.locator('#boardRoot .board-column[data-column="verify"] .board-card[data-item-id="monitoring-alerts"]')).to_be_visible(timeout=10000)


def test_empty_database_explains_how_to_start(page, empty_server):
    page.goto(f"{empty_server.viewer_url}/task-viewer/#tasks")
    expect(page.locator("#projectRoot")).to_contain_text("タスクがまだ登録されていません")
    assert page.errors == []


def test_complete_from_nearby_list_keeps_the_row_in_place(page, server):
    open_viewer(page, server)
    nearby = page.locator("#todayPanel")
    first_before = nearby.locator(".status-toggle").first.get_attribute("data-item-id")
    nearby.locator(f'.status-toggle[data-item-id="{first_before}"]').click()
    expect(page.locator("#statusMessage")).to_contain_text("完了にしました")
    assert server.item(first_before)["status"] == "done"
    # The completed row is still the first row, now showing "done", so nothing shifted under the cursor.
    expect(nearby.locator(".status-toggle").first).to_have_attribute("data-item-id", first_before)
    expect(nearby.locator(".status-toggle").first).to_contain_text("done")
    page.locator("#undoStatus").click()
    expect(page.locator("#statusMessage")).to_contain_text("未完了に戻しました")
    assert server.item(first_before)["status"] == "open"


def test_edit_from_nearby_list(page, server):
    open_viewer(page, server)
    page.locator("#todayPanel .edit-item").first.click()
    expect(page.locator("#editDialog")).to_be_visible()
    page.locator("#editCancel").click()
    expect(page.locator("#editDialog")).not_to_be_visible()


def test_board_warns_when_too_many_tasks_are_in_progress(page, server):
    open_viewer(page, server, "board")
    expect(page.locator(".board-wip-note")).to_have_count(0)
    server.operate([
        {"op": "update_item", "id": item_id, "status": "doing"}
        for item_id in ("switch-install", "switch-install-review", "monitoring-alerts", "year-end-submit")
    ])
    expect(page.locator(".board-wip-note")).to_contain_text("着手中が4件あります", timeout=10000)


def box(page, selector):
    return page.locator(selector).bounding_box()


def test_nearby_list_sits_left_of_the_tree_on_wide_screens(page, server):
    open_viewer(page, server)
    nearby, surface = box(page, "#nearbySection"), box(page, "#mainSurface")
    assert nearby["x"] + nearby["width"] <= surface["x"]
    assert abs(nearby["y"] - surface["y"]) < 2

    # The board keeps the same left column, so switching tabs does not move the layout,
    # and its five columns still fit without scrolling sideways.
    page.get_by_role("tab", name="看板").click()
    nearby, surface = box(page, "#nearbySection"), box(page, "#mainSurface")
    assert nearby["x"] + nearby["width"] <= surface["x"]
    assert abs(nearby["y"] - surface["y"]) < 2
    expect(page.locator(".board-column")).to_have_count(5)
    last_column = box(page, ".board-column:last-child")
    assert last_column["x"] + last_column["width"] <= surface["x"] + surface["width"] + 1
    # Narrower columns must not cut off where a card belongs.
    expect(page.locator(".board-path").first).to_be_visible()
    assert page.evaluate(
        "[...document.querySelectorAll('.board-path')].every((el) => el.scrollWidth <= el.clientWidth)"
    )


def test_nearby_list_stays_above_the_tabs_on_phones(page, server):
    page.set_viewport_size({"width": 375, "height": 800})
    open_viewer(page, server)
    nearby, surface = box(page, "#nearbySection"), box(page, "#mainSurface")
    assert nearby["y"] + nearby["height"] <= surface["y"]
    assert page.evaluate("document.documentElement.scrollWidth") <= 375


def test_side_project_list_filters_the_tree_on_wide_screens(page, server):
    open_viewer(page, server)
    expect(page.locator("#projectSelect")).to_be_hidden()
    nav = page.get_by_role("navigation", name="Projects")
    nav.get_by_role("button", name=re.compile("^Monitoring dashboard")).click()
    expect(nav.get_by_role("button", name=re.compile("^Monitoring dashboard"))).to_have_attribute("aria-current", "true")
    expect(page.locator("#projectRoot").get_by_role("heading", name="Monitoring dashboard")).to_be_visible()
    expect(page.locator("#projectRoot").get_by_role("heading", name="Network switch replacement")).to_have_count(0)
    # The hidden select follows, so narrow screens and reloads keep the same filter.
    expect(page.locator("#projectSelect")).to_have_value("monitoring")
    nav.get_by_role("button", name="すべて").click()
    expect(page.locator("#projectRoot").get_by_role("heading", name="Network switch replacement")).to_be_visible()


def test_project_select_replaces_the_side_list_on_phones(page, server):
    page.set_viewport_size({"width": 375, "height": 800})
    open_viewer(page, server)
    expect(page.locator("#projectSelect")).to_be_visible()
    expect(page.locator("#projectNav")).to_be_hidden()
    page.get_by_role("tab", name="看板").click()
    expect(page.locator("#projectSelect")).to_be_visible()
    expect(page.locator("#projectNav")).to_be_hidden()


def test_side_project_list_filters_the_board_on_wide_screens(page, server):
    open_viewer(page, server, view="board")
    expect(page.locator("#projectSelect")).to_be_hidden()
    nav = page.get_by_role("navigation", name="Projects")
    nav.get_by_role("button", name=re.compile("^Year-end paperwork")).click()
    expect(page.locator("#boardRoot").get_by_text("Submit year-end paperwork")).to_be_visible()
    expect(page.locator("#boardRoot").get_by_text("Install switches on site")).to_have_count(0)


def test_assets_are_local_and_icons_render(page, server):
    # Tailwind CSS, Phosphor Icons and Noto Sans JP come from the viewer itself (Vite), never from a CDN.
    requests = []
    page.on("request", lambda request: requests.append(request.url))
    open_viewer(page, server)
    page.wait_for_load_state("networkidle")
    assert requests and all(url.startswith(server.viewer_url) for url in requests), requests
    expect(page.get_by_role("tab", name="Tasks").locator("svg")).to_have_count(1)
    assert page.evaluate("document.fonts.check('16px \"Noto Sans JP\"')")
