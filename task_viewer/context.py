from __future__ import annotations

import argparse
import json
from pathlib import Path

from .context_state import (
    format_context_markdown,
    format_context_state,
    format_prompt,
    read_context_state,
    write_context_markdown,
)
from .paths import CONTEXT_FILE, CONTEXT_MARKDOWN_FILE, ROOT, TASK_FILE


def main() -> None:
    parser = argparse.ArgumentParser(description="Show the task selected in Task Context Viewer.")
    parser.add_argument("--json", action="store_true", help="print machine-readable JSON")
    parser.add_argument("--prompt", action="store_true", help="print compact AI-readable context")
    parser.add_argument("--markdown", action="store_true", help="print generated Markdown context")
    parser.add_argument("--write-md", action="store_true", help="write the current-context.md snapshot in the data directory")
    parser.add_argument("--validate", action="store_true", help="print validation warnings and exit non-zero when any exist")
    parser.add_argument("--today", type=int, default=5, help="number of today-queue items to include")
    args = parser.parse_args()

    state = read_context_state(TASK_FILE, CONTEXT_FILE, ROOT, today_limit=args.today)

    if args.write_md:
        write_context_markdown(CONTEXT_MARKDOWN_FILE, state)
        print(f"Wrote {relative_path(CONTEXT_MARKDOWN_FILE)}")

    if args.validate:
        if state["validation"]:
            for warning in state["validation"]:
                print(f"{warning['code']}: {warning['message']}")
            raise SystemExit(1)
        print("Context validation passed.")
        return

    if args.json:
        print(json.dumps(state, ensure_ascii=False, indent=2))
        return

    if args.prompt:
        print(format_prompt(state))
        return

    if args.markdown:
        print(format_context_markdown(state), end="")
        return

    if not args.write_md:
        print(format_context_state(state))


def relative_path(path: Path) -> str:
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


if __name__ == "__main__":
    main()
