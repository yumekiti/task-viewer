"""Show the Project/Item selected in the Task Context Viewer, for AI/CLI sessions.

Reads through the server API (the server is the only process that opens the
task database). If the server is not running, `data/current-context.md` still
holds the last snapshot the viewer wrote.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .context_state import (
    format_context_markdown,
    format_context_state,
    format_prompt,
    write_context_markdown,
)
from .paths import CONTEXT_MARKDOWN_FILE, ROOT
from .tasks import ApiClient, CliError


def main(argv: list[str] | None = None, client: ApiClient | None = None) -> int:
    parser = argparse.ArgumentParser(description="Show the task selected in Task Context Viewer.")
    parser.add_argument("--json", action="store_true", help="print machine-readable JSON")
    parser.add_argument("--prompt", action="store_true", help="print compact AI-readable context")
    parser.add_argument("--markdown", action="store_true", help="print generated Markdown context")
    parser.add_argument("--write-md", action="store_true", help="write the current-context.md snapshot in the data directory")
    parser.add_argument("--validate", action="store_true", help="print validation warnings and exit non-zero when any exist")
    parser.add_argument("--today", type=int, default=5, help="number of today-queue items to include")
    args = parser.parse_args(argv)

    client = client or ApiClient()
    try:
        state = client.get_context(today=args.today)
    except CliError as error:
        print(f"error: {error.message}", file=sys.stderr)
        return error.code

    if args.write_md:
        write_context_markdown(CONTEXT_MARKDOWN_FILE, state)
        print(f"Wrote {relative_path(CONTEXT_MARKDOWN_FILE)}")

    if args.validate:
        if state["validation"]:
            for warning in state["validation"]:
                print(f"{warning['code']}: {warning['message']}")
            return 1
        print("Context validation passed.")
        return 0

    if args.json:
        print(json.dumps(state, ensure_ascii=False, indent=2))
    elif args.prompt:
        print(format_prompt(state))
    elif args.markdown:
        print(format_context_markdown(state), end="")
    elif not args.write_md:
        print(format_context_state(state))
    return 0


def relative_path(path: Path) -> str:
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


if __name__ == "__main__":
    raise SystemExit(main())
