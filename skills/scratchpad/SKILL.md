---
name: scratchpad
description: "Draw and maintain a persistent, interactive Scratchpad canvas (plans, canonical tasks, charts, diffs, diagrams, guided code tours, variants, or custom HTML) via MCP tools or the `scratchpad` CLI."
---

# Scratchpad

Scratchpad is a persistent interactive canvas decoupled from chat scrollback. Use it for anything that benefits from updating in place alongside a conversation — plans, task boards, decision matrices, charts, architecture diagrams, guided multi-file code reviews, or bespoke HTML widgets.

## When to use which tool

- **Create/replace the canvas**: `scratchpad_set({ title?, subtitle?, layout?, tasks?, blocks })`
  - **Prefer passing `layout`** (sanitized HTML/CSS with `<block id="..." />` slots) for compact, readable multi-column canvases instead of a flat stack of bordered cards.
  - Keep **stable `id`s** on blocks, tasks, and options so user annotations and replies survive updates.
- **Incremental block updates**: `scratchpad_upsert_block({ block, ... })` — update one block without rewriting `layout` or sibling blocks.
- **Canonical tasks** (shared across `checklist`, `board`, and `timeline` blocks with `source: "tasks"`):
  - Always use `scratchpad_task_list`, `scratchpad_task_add`, `scratchpad_task_update`, and `scratchpad_task_remove` for single-task reads/writes instead of rewriting whole checklist/board blocks.
- **Comments & feedback**:
  - Call `scratchpad_read` when notified of unread annotations or manual user edits.
  - Use `scratchpad_comment` to start a thread on a block or on `__canvas__` (whole document).
  - Use `scratchpad_resolve_annotation({ annotationIds, resolved: true, reply })` — `reply` nests directly inside the comment thread.

## CLI parity

Every capability is also exposed via the `scratchpad` CLI (`scratchpad --help`, `scratchpad <noun> --help`):
- `session`, `block`, `task`, `note`, `layout`, `edits`, `history`, `prefs`, `export`, `serve`, `mcp`.
- Supports `-s/--session`, `--json`, `-q/--quiet` (IDs only for piping), and `--file <path|->` (stdin).
