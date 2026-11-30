"""Browser tests for the viewer. Each test gets its own api server and fresh data directory.

The pages come from one Vite server (viewer/) for the whole session, the same way the viewer
service serves them; it forwards /api to whichever api server the current test started. Tests run
one at a time, so every api server uses the same port.
"""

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


API_PORT = free_port()
API_URL = f"http://127.0.0.1:{API_PORT}"


def wait_for(url: str, attempts: int = 300) -> bool:
    for _ in range(attempts):
        try:
            urllib.request.urlopen(url, timeout=1)
            return True
        except OSError:
            time.sleep(0.1)
    return False


class Server:
    def __init__(self, base_url: str, viewer_url: str, env: dict):
        # base_url is the api server; viewer_url is the Vite origin the browser opens.
        self.base_url = base_url
        self.viewer_url = viewer_url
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


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        yield browser
        browser.close()


@pytest.fixture(scope="session")
def viewer_url(browser):
    port = free_port()
    process = subprocess.Popen(
        ["node", "node_modules/vite/bin/vite.js"],
        cwd=ROOT / "viewer",
        env={**os.environ, "TASK_API_URL": API_URL, "VIEWER_PORT": str(port)},
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    url = f"http://127.0.0.1:{port}"
    if not wait_for(url + "/task-viewer/"):
        process.terminate()
        raise RuntimeError("vite did not start")
    # Load the page once so Vite finishes bundling dependencies before the first test,
    # instead of reloading the page in the middle of it.
    page = browser.new_page()
    page.goto(url + "/task-viewer/")
    page.wait_for_load_state("networkidle")
    page.close()
    yield url
    process.terminate()
    process.wait(timeout=5)


def start_server(tmp_path: Path, import_sample: bool, viewer_url: str):
    env = {**os.environ, "TASK_ROOT": str(ROOT), "TASK_DATA_DIR": str(tmp_path)}
    process = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", str(API_PORT)],
        cwd=ROOT,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if not wait_for(API_URL + "/api/revision", attempts=100):
        process.terminate()
        raise RuntimeError("server did not start")
    if import_sample:
        subprocess.run(
            [sys.executable, "-m", "api.import_markdown", "--task-file", str(SAMPLE)],
            cwd=ROOT,
            env={**env, "TASK_API_URL": API_URL},
            check=True,
            stdout=subprocess.DEVNULL,
        )
    return process, Server(API_URL, viewer_url, env)


@pytest.fixture
def server(tmp_path, viewer_url):
    process, srv = start_server(tmp_path, True, viewer_url)
    yield srv
    process.terminate()
    process.wait(timeout=5)


@pytest.fixture
def empty_server(tmp_path, viewer_url):
    process, srv = start_server(tmp_path, False, viewer_url)
    yield srv
    process.terminate()
    process.wait(timeout=5)


@pytest.fixture
def page(browser):
    context = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ja-JP", timezone_id="Asia/Tokyo")
    page = context.new_page()
    page.errors = []
    page.on("pageerror", lambda error: page.errors.append(str(error)))
    yield page
    context.close()
