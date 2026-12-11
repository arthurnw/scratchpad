---
name: scratchpad
description: "Draw and maintain a persistent, interactive Scratchpad canvas (plans, canonical tasks, charts, diffs, diagrams, guided code tours, variants, or custom HTML) via MCP tools or the `scratchpad` CLI."
---

# Scratchpad

Scratchpad is a persistent interactive workspace decoupled from chat scrollback. Use it when an artifact outgrows a chat message or needs to stay visible and evolve across turns — interactive UI mockups (`html`, `fullBleed: true` on its own sub-tab), architecture diagrams, running task boards/plans, living specs or decision matrices, multi-file code tours, large comparisons, or anything the user will annotate, edit in place, or export.

## Boundary & visual density rules

- **Inline chat vs. Scratchpad**: prefer normal chat replies or inline UI cards for quick, point-in-time answers that fit comfortably in chat (test runs, build logs, single charts, quick one-off decisions). Use Scratchpad once something is too wide/complex for chat, replaces a browser preview, or will be iterated on across turns. Never duplicate the same artifact in both.
- **Show, don't write walls of text**: fit the typed block to the data:
  - **Open decisions / clear choices with options** (yes/no, A/B/C, "Needs you" lists) → `choices` (interactive single/multi-select cards with optional `recommended` badge and custom "Other" input — **never** bury options in a `checklist`, `markdown`, or `table`).
  - **Weighted multi-criteria tradeoff matrices** (criteria sliders + 0–10 numeric scores) → `decision`.
  - **Visual or content design options to compare** → `variants`.
  - **Work items / plans** → canonical `tasks[]` projected into `checklist`, `board`, or `timeline`.
  - **KPIs** → `metrics`; **flows** → `diagram`; **comparisons** → `table`; **trends** → `chart`; **verification** → `acceptance`; **multi-file review** → `code_tour`; **before/after visuals** → `compare`; **interactive mockups** → `html`.
  - Keep `markdown` blocks short (1–4 lines or tight callouts); use a CSS grid in `layout` for compact density, and give a 1–2 sentence verdict in chat without restating the canvas.
- **Sub-tabs (`pages`)**: once the canvas grows beyond ~5–6 blocks (~2–3 screens) or mixes distinct artifacts (e.g. a plan + a UI mockup), organize it into sub-tabs via `pages: [{ id, title, layout?, blockIds }]` or `pageId` on `scratchpad_upsert_block`.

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
- `session`, `block` (`ls|get|set|pick|rm`), `task`, `note`, `layout`, `edits`, `history`, `prefs`, `export`, `serve`, `mcp`.
- Supports `-s/--session`, `--json`, `-q/--quiet` (IDs only for piping), and `--file <path|->` (stdin).
