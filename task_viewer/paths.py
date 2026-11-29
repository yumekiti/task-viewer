"""Single source of truth for where task data and context state files live.

All data files default to ``<TASK_ROOT>/data/``. ``TASK_DATA_DIR`` moves the whole
directory; the per-file variables override individual files.
"""

from __future__ import annotations

import os
from pathlib import Path


def _env_path(name: str, default: Path) -> Path:
    return Path(os.environ.get(name) or default).resolve()


ROOT = _env_path("TASK_ROOT", Path.cwd())
DATA_DIR = _env_path("TASK_DATA_DIR", ROOT / "data")
TASK_FILE = _env_path("TASK_FILE", DATA_DIR / "2026h2.md")
CONTEXT_FILE = _env_path("CONTEXT_FILE", DATA_DIR / "current-context.json")
CONTEXT_MARKDOWN_FILE = _env_path("CONTEXT_MARKDOWN_FILE", DATA_DIR / "current-context.md")
CONTEXT_HISTORY_FILE = _env_path("CONTEXT_HISTORY_FILE", DATA_DIR / "context-history.jsonl")
DB_FILE = _env_path("TASK_DB_FILE", DATA_DIR / "tasks.db")
BACKUP_DIR = _env_path("TASK_BACKUP_DIR", DATA_DIR / "backups")
STATIC_DIR = Path(__file__).resolve().parent / "static"
