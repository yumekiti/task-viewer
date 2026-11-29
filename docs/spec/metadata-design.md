# Metadata Design

> 状態: 旧形式（2026-11-29 にSQLiteへ切り替え済み）。タスクの正本は `data/tasks.db` で、形式は [task-store.md](./task-store.md)。この文書は、取り込みスクリプト（`python3 -m task_viewer.import_markdown`）が読むMarkdownの形式としてのみ有効。

## Purpose

`data/<period>.meta.md` is the AI/tool-facing state file for the human-readable task Markdown.

The human file answers "what should I read and edit quickly?"
The metadata file answers "what does the tool need to know to route, prioritize, audit, and update safely?"

Do not add noisy lifecycle fields to the human file. Put lifecycle, routing, and operational state in metadata.

## Design Principles

- Keep human Markdown readable.
- Keep stable IDs in both files connected by hidden comments.
- Treat metadata as the source for AI routing, dates, lifecycle state, and audit-friendly task history.
- Use `unknown` when a value is not known. Do not invent dates.
- Update metadata in the same change as the human Markdown.
- Prefer adding explicit columns over hiding important state in free-form notes.
- Keep the MVP schema practical. Capture fields needed for routing, prioritization, ownership, hierarchy, and safe updates now; leave complex project-management analytics as optional extension fields.
- Preserve parent-child relationships. The app must know whether a row is a project-level note, a child detail of a task, a follow-up action created by a task, or an unrelated sibling.

## Core Entities

### Project

A project is a continuing context such as `目標設定`, `LYGrafanaの構築`, or `定常業務`.

Required fields:

| field | meaning |
| --- | --- |
| id | Stable project ID. |
| workspace | Workspace ID. |
| title | Human title. |
| status | `active`, `waiting`, `blocked`, `mostly-done`, `closed`, `not-started`, `recurring`, or `low-priority`. |
| owner | Primary owner, or `unknown`. |
| created | Date this project/context was first registered, or `unknown`. |
| updated | Date this project metadata or human project content was last changed, or `unknown`. |
| closed | Date the project was closed, or `unknown`. |
| routing keywords | Keywords used to match chat input to this project. |

### Action Item

An action item is a checkbox-backed task or schedule entry.

Required fields:

| field | meaning |
| --- | --- |
| id | Stable item ID matching `<!-- item:<id> -->` in the human file when the item is actionable. |
| project | Project ID. |
| kind | `task`, `schedule`, `decision`, `link`, or another explicit type. |
| status | `open`, `waiting`, `blocked`, `delegated`, `verify`, `done`, or `closed`. |
| priority | `high`, `normal`, `low`, or `unknown`. |
| owner | Primary owner, or `unknown`. |
| assignee | Person or group expected to act next, or `unknown`. |
| created | Date this item was first registered, or `unknown`. |
| updated | Date this item was last changed, or `unknown`. |
| start | Earliest date to start acting, or `unknown`. |
| due | Due or scheduled date, or `unknown`. |
| completed | Date the item became complete/closed, or `unknown`. |
| recurrence | Recurrence rule or cadence, or `none`. |
| blocked_by | Blocking dependency, person, system, or `none`. |
| parent | Parent project or action item ID. Use the project ID for top-level project actions. Use an action item ID for follow-up actions created by a specific task. |
| source | Where the task came from: `user`, `chat`, `markdown`, `import`, link ID, or `unknown`. |
| action_required | `yes` if it should appear in action extraction, otherwise `no`. Nearby suggestions still require a known `due` date. |
| tags | Comma-separated routing/filter tags, or `none`. |
| title | Short human-readable title. |

### Reference Item

A reference item is non-action context: note, completion note, delegated history, link summary, decision, or background.

Required fields:

| field | meaning |
| --- | --- |
| id | Stable reference ID. |
| project | Project ID. |
| kind | `note`, `link`, `decision`, `completion`, or another explicit type. |
| status | `context`, `waiting`, `delegated`, `verify`, `closed`, or another explicit non-action state. |
| source | Where this reference came from, or `unknown`. |
| created | Date this reference was first registered, or `unknown`. |
| updated | Date this reference was last changed, or `unknown`. |
| related_item | Action item ID this reference supports, or `none` when it is project-level context. |
| tags | Comma-separated routing/filter tags, or `none`. |
| title | Short summary. |

## Field Tiers

### Required MVP Fields

These fields should exist before the app relies on metadata for daily operation.

- Identity: `id`, `project`, `workspace`, `kind`, `title`.
- Lifecycle: `status`, `created`, `updated`, `due`, `completed`, `closed`.
- Action extraction: `action_required`.
- Routing: `routing keywords`, `tags`.
- Ownership: `owner`, `assignee`.
- Hierarchy: `parent`, `related_item`.
- Blocking/waiting: `blocked_by`.
- Recurrence: `recurrence`.
- Provenance: `source`.

### Useful Later Fields

These are valuable, but can wait until the workflow needs them.

- `estimate`: rough effort such as `15m`, `1h`, `half-day`.
- `actual`: actual time spent.
- `impact`: business/user impact.
- `confidence`: confidence in AI routing or extracted due date.
- `depends_on`: one or more dependency IDs.
- `external_ref`: Jira, Wiki, Slack, GitHub, or other external identifier.
- `last_reviewed`: last time the user or AI reviewed this item.
- `snoozed_until`: date to suppress from nearby suggestions.
- `reminder`: reminder date/time if different from due.
- `visibility`: `private`, `team`, or `public` when sharing becomes relevant.

## Table Schemas

### Projects

```md
| id | workspace | title | status | owner | created | updated | closed | routing keywords |
```

### Action Required Items

```md
| id | project | kind | status | priority | owner | assignee | created | updated | start | due | completed | recurrence | blocked_by | parent | source | action_required | tags | title |
```

The table name remains `Action Required Items` for now for compatibility, but rows may include completed items for lifecycle continuity. `action_required` decides whether the row appears in future-action views.

### Reference Items

```md
| id | project | kind | status | source | created | updated | related_item | tags | title |
```

## Hierarchy Semantics

The visible hierarchy is:

```text
Workspace
  Project
    Action item
      Detail bullets
      Related reference items
      Follow-up action items
    Project notes
```

Rules:

- A checkbox with no action-item parent is a direct child of its project.
- An indented Markdown bullet under a checkbox is a detail of that checkbox, not a separate sibling item.
- A `Note:` with `related_item = none` is project-level context and must render under `Project notes`, not beside action rows as if it were another task.
- A `Note:` with `related_item = <item-id>` is child context for that action item.
- A follow-up task created from a completed task should set `parent = <completed-item-id>`.
- A follow-up task created from a project-level progress log should set `parent = <project-id>` until a more specific parent is chosen.
- UI must not flatten tasks, notes, and follow-ups into one same-weight list. If hierarchy is unknown, show the item under the project with an explicit section label rather than implying an arbitrary sibling relationship. The visual treatment can use indentation, tree lines, spacing, or grouped sections; readability decides the presentation.

## Date Semantics

Use ISO date strings: `YYYY-MM-DD`.

- `created`: when the item/project/reference was first registered in this task system.
- `updated`: when the metadata or corresponding human Markdown row was last changed.
- `due`: when action is due or scheduled.
- `completed`: when the task became done or closed.
- `closed`: when the project became closed.
- `start`: when a task should first become visible/actionable.
- `snoozed_until`: when a hidden task should reappear, if this optional field is added.
- `unknown`: known to be unavailable or not yet backfilled.

For historical data imported from a Markdown file, set unknown lifecycle dates to `unknown` until there is evidence.

## Update Rules

When an item is completed:

- Change the human checkbox from `[ ]` to `[x]`.
- Set item `status` to `done` or `closed`.
- Set `action_required` to `no`.
- Set `completed` to the operation date.
- Set `updated` to the operation date.
- Clear `blocked_by` to `none` unless the blocker remains relevant as history in a Reference Item.
- Add a Reference Item for any completion note.
- If the project has no remaining `action_required = yes` rows, set project `status` to `closed`, `closed` to the operation date, and `updated` to the operation date.

When a waiting task is created:

- Create a checkbox in the human file.
- Create an Action Item row.
- Set `created` and `updated` to the operation date.
- Set `priority` to `normal` unless the user or source implies otherwise.
- Set `owner` to the project owner or `unknown`.
- Set `assignee` to the person/group expected to act next, or `unknown`.
- Set `due` to a known date or `unknown`.
- Set `completed` to `unknown`.
- Set `recurrence` to `none` unless the task is recurring.
- Set `blocked_by` to the waiting target when known.
- Set `parent` to the completed/current item when the waiting task came from that item, or to the project ID when it came from a project-level progress log.
- Set `source` to `chat` for chat-created updates, `markdown` for imported human rows, or another explicit source.
- Set `action_required` to `yes` unless the waiting state is only historical context.

When only a note is added:

- Add `Note:` to the human file when it helps human scanning.
- Add or update a Reference Item when it helps routing, history, or future answers.
- Set `created` for new notes and `updated` for changed notes.
- Set `related_item` when the note explains a specific task completion, blocker, or decision.
- Set `related_item = none` for project-level notes so the UI can render them as project context.

## Current Migration State

`data/2026h2.meta.md` uses the expanded table headers for Projects, Action Required Items, and Reference Items. Historical lifecycle dates that cannot be proven stay as `unknown`; visible dates are only backfilled as `due` when they clearly represent a due or scheduled date.

Remaining work:

1. Backfill `created`, `updated`, `completed`, `owner`, and `assignee` only when there is evidence.
2. Update future task-editing paths so completion updates set `updated` and `completed` at the same time as the human checkbox.
3. Keep the Web viewer read-oriented; it should persist Current Context but not own broad task mutation.
4. Add tests before relying on expanded metadata for UI behavior.

## Known Current Gap

Many historical lifecycle fields are still intentionally `unknown`. Do not infer creation or completion dates from chat memory or from visible task titles unless the task source clearly says that date is the lifecycle event.
