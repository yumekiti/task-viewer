# Markdown Task Management Format

> 状態: 旧形式（2026-11-29 にSQLiteへ切り替え済み）。タスクの正本は `data/tasks.db` で、形式は [task-store.md](./task-store.md)。この文書は、取り込みスクリプト（`python3 -m task_viewer.import_markdown`）が読むMarkdownの形式としてのみ有効。

## Goal

Markdown should remain readable for humans while still giving AI enough structure to route, summarize, and prioritize work.

The recommended pattern is a two-file model:

- Human-facing task file: `data/<period>.md`
- AI-facing metadata file: `data/<period>.meta.md`

## Why Separate Files

Dates, updated timestamps, stable IDs, routing keywords, and status labels are useful for AI, but they make a normal task list noisy. The human file should be pleasant to scan. The metadata file can be dense because it is not the primary reading surface.

## Human File Rules

Keep the main task file organized by workspace and project.

Use:

- Headings for workspace and project.
- Hidden HTML comments for stable IDs.
- Checkboxes for actionable items.
- Short visible dates only when they help the user act.
- `Note:` bullets for context that is not directly actionable.

Avoid:

- Per-item IDs.
- Updated timestamps.
- Confidence scores.
- Routing keywords.
- Large metadata tables.

## Stable ID Linkage

Use hidden HTML comments to connect the readable Markdown file with the metadata file.

Project ID:

```md
#### Zabbix運用

<!-- project:zabbix-ops -->
```

Action item ID:

```md
<!-- item:zabbix-acl-doc -->
- [ ] ACL設定をAnsibleで撒く手順をドキュメント化する
```

Rules:

- Project comments appear directly under the project heading.
- Item comments appear directly above the checkbox they identify.
- IDs must be stable across renames.
- IDs in the human file must match IDs in `data/<period>.meta.md`.
- Keep IDs hidden unless visible IDs become useful to the user.

## Metadata File Rules

Use the metadata file for AI and tool support.

Detailed metadata schema and lifecycle rules are defined in [metadata-design.md](./metadata-design.md). This file only describes the relationship between human Markdown and metadata.

Track:

- Stable IDs.
- Workspace and project IDs.
- Item kind (allowed values per table are defined in [metadata-design.md](./metadata-design.md)).
- Status (allowed values per table are defined in [metadata-design.md](./metadata-design.md)).
- Lifecycle fields such as `created`, `updated`, `due`, and `completed`, using `unknown` when evidence is unavailable.
- Action-required state derived from unchecked checkboxes.
- Parent/related-item relationships that preserve task hierarchy.
- Routing keywords.
- Owner, assignee, source, recurrence, blockers, priority, and tags when useful for routing or operations.
- Ambiguous input examples.
- Completion/context notes that help future routing, stored under `Reference Items`.

When the human file gains a completion `Note:`, add the same fact to `Reference Items` with a stable note ID. If a project has no remaining action-required items after a completion update, mark the project status as `closed` or another accurate non-active state. Do not leave a project `active` only because its old metadata row was active.

## Meaning of Checkboxes

An unchecked checkbox is the Markdown structure for future action. Plain Markdown can be hard to scan in long lists, so the web viewer is responsible for visual emphasis instead of adding extra symbols to the source file.

Rules:

- `- [ ] ...` means an unfinished task that should appear in action extraction. It appears in the viewer's "nearby" suggestions only when a date is present and can be extracted as `due`.
- `- [x] ...` means completed work.
- `Note: ...` means context, history, or reference information.
- An indented bullet under a checkbox is child detail for that checkbox.
- A top-level `Note:` is project context unless metadata says it is related to a specific item.
- Do not use an unchecked checkbox for plain context. Convert it to `Note:` if it is not future work.

## Web Viewer

Use the web viewer (`/task-viewer/`) to read the task list when scanning is more important than raw Markdown editing. The viewer highlights open tasks, separates completed work and notes, and provides workspace filtering and search.

The viewer is part of the product direction, not a temporary workaround. The goal is a site that manages readable `.md` files, preserves task relationships, and writes the selected context to `data/current-context.json` plus the generated `data/current-context.md` snapshot so local AI/CLI sessions in this repository can read it.

Implementation notes:

- Build the viewer from `viewer/` (Vite + React); `task_viewer/static/` holds the generated output.
- Use `task_viewer/api.py` as the local FastAPI server for static serving and context state APIs.
- Use `task_viewer/model.py` as the shared parser for the Web API and local context CLI.
- Use `task_viewer/context_state.py` for shared current-context normalization, prompt/Markdown rendering, validation, and context-history writes.
- Use `task_viewer/context.py` as the local AI/CLI session entry point for reading the selected Project/Item.
- Use Tailwind CSS for layout and visual states.
- Use Phosphor Icons for interface icons.
- Use Noto Sans JP as the UI font from local static assets.
- Load Markdown from `data/2026h2.md`; avoid duplicating task data in JavaScript.
- Run the viewer via `docker compose up task-viewer`; avoid host-installed dev servers.
- The Web UI must not own chat, natural-language routing, or write proposals. Those belong to the external assistant or editing layer.
- Treat visual hierarchy, filtering, and current-context selection as the web layer's responsibility, not Markdown syntax's responsibility.
- The Tasks view must show hierarchy explicitly. Project notes are not action rows. Task details and related references should render visually as children of their parent task when metadata provides the relationship; the UI may use indentation, tree lines, spacing, or section labels depending on readability.

## Update Rule

When a task is added, moved, completed, or renamed, update both files in the same change. If only the human file changes, AI context will drift. If only the metadata file changes, the user-facing list becomes untrustworthy. Completion updates should synchronize checkbox status, action-required state, project status when applicable, and any new reference note.

## Current Example

The current trial files are:

- `data/2026h2.md`
- `data/2026h2.meta.md`
- `data/samples/2026h2.example.md` and `data/samples/2026h2.example.meta.md` (committed sample data; the real files above are gitignored)
- `task_viewer/static/` (built viewer)
- `viewer/src/` (viewer source)
- `task_viewer/api.py`
- `task_viewer/model.py`
- `task_viewer/context.py`
