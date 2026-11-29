"""Browser tests for the viewer. Each test gets its own server and fresh data directory."""

import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SAMPLE = ROOT / "data" / "samples" / "2026h2.example.md"


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class Server:
    def __init__(self, base_url: str, env: dict):
        self.base_url = base_url
        self.env = env

    def get(self, path: str) -> dict:
        with urllib.request.urlopen(self.base_url + path, timeout=5) as response:
            return json.loads(response.read())

    def operate(self, operations: list[dict]) -> dict:
        revision = self.get("/api/revision")["revision"]
        request = urllib.request.Request(
            self.base_url + "/api/tasks/operations",
            data=json.dumps({"source": "cli", "operations": operations}).encode(),
            headers={"Content-Type": "application/json", "If-Match": f'"rev-{revision}"'},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=5) as response:
            return json.loads(response.read())

    def item(self, item_id: str) -> dict:
        return next(item for item in self.get("/api/tasks")["items"] if item["id"] == item_id)


def start_server(tmp_path: Path, import_sample: bool):
    port = free_port()
    env = {**os.environ, "TASK_ROOT": str(ROOT), "TASK_DATA_DIR": str(tmp_path)}
    process = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "task_viewer.api:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=ROOT,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    base_url = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            urllib.request.urlopen(base_url + "/api/revision", timeout=1)
            break
        except OSError:
            time.sleep(0.1)
    else:
        process.terminate()
        raise RuntimeError("server did not start")
    if import_sample:
        subprocess.run(
            [sys.executable, "-m", "task_viewer.import_markdown", "--task-file", str(SAMPLE)],
            cwd=ROOT,
            env={**env, "TASK_API_URL": base_url},
            check=True,
            stdout=subprocess.DEVNULL,
        )
    return process, Server(base_url, env)


@pytest.fixture
def server(tmp_path):
    process, srv = start_server(tmp_path, import_sample=True)
    yield srv
    process.terminate()
    process.wait(timeout=5)


@pytest.fixture
def empty_server(tmp_path):
    process, srv = start_server(tmp_path, import_sample=False)
    yield srv
    process.terminate()
    process.wait(timeout=5)


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        yield browser
        browser.close()


@pytest.fixture
def page(browser):
    context = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ja-JP", timezone_id="Asia/Tokyo")
    page = context.new_page()
    page.errors = []
    page.on("pageerror", lambda error: page.errors.append(str(error)))
    yield page
    context.close()
