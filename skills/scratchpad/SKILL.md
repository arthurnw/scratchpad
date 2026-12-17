---
name: scratchpad
description: "Draw and maintain a persistent, interactive Scratchpad canvas (plans, canonical tasks, charts, diffs, diagrams, guided code tours, variants, or custom HTML) via MCP tools or the `scratchpad` CLI."
---

# Scratchpad

Scratchpad is a persistent interactive workspace decoupled from chat scrollback. Use it when an artifact outgrows a chat message or needs to stay visible and evolve across turns — interactive UI mockups (`html`, `fullBleed: true` on its own sub-tab), architecture diagrams, running task boards/plans, living specs or decision matrices, multi-file code tours, large comparisons, or anything the user will annotate, edit in place, or export.

## Boundary, lifecycle & visual density rules

- **Inline chat vs. Scratchpad**: prefer normal chat replies or inline UI cards for quick, point-in-time answers that fit comfortably in chat (test runs, build logs, single charts, quick one-off decisions). Use Scratchpad once something is too wide/complex for chat, replaces a browser preview, or will be iterated on across turns. Never duplicate the same artifact in both.
- **Match the canvas shape to the task**:
  1. *Focused working note* — 1–2 blocks for co-editing a draft or single diagram (don't invent tabs or KPIs).
  2. *Living tracker / war-room* — keep `Overview` strictly to current state + active decisions; collapse (`collapsed: true`) or remove settled deep-dives.
  3. *Synthesis / architecture canvas* — start with a tight 1-page frame and branch into tabs as topics grow, rather than dumping 5 tabs and 10 open questions on rev 1.
- **Treat Scratchpad as current state, not an append-only log**:
  - Always set a 1-line `subtitle` stating the current goal or status so reopening a thread immediately orients the reader.
  - When a decision lands or work finishes, reconcile dependent blocks in the same turn (don't leave merged PRs or settled debates looking active) and either remove or collapse (`collapsible: true, collapsed: true`, supported on any block) superseded deep-dives.
  - Keep each decision next to its evidence — don't put a question on `Overview` and its table alone on another tab, and avoid scattering `choices` across 3+ tabs.
- **Show, don't write walls of text**: fit the typed block to the data:
  - **Open decisions / clear choices with options** (yes/no, A/B/C, "Needs you" lists) → `choices` (interactive single/multi-select cards with optional `recommended` badge and custom "Other" input — **never** bury options in a `checklist`, `markdown`, or `table`).
  - **Weighted multi-criteria tradeoff matrices** (criteria sliders + 0–10 numeric scores) → `decision`.
  - **Visual or content design options to compare** → `variants`.
  - **Work items / plans** → canonical `tasks[]` projected into `checklist`, `board`, or `timeline` (don't render two projections of the same `tasks[]` back-to-back on the same tab).
  - **KPIs** → `metrics`; **flows** → `diagram` (Mermaid — default to `flowchart TD` for >4 nodes or multi-stage pipelines; only use `LR` for ≤4 short nodes; wrap long node labels with `<br/>` and stack subgraphs vertically); **comparisons** → `table`; **trends** → `chart`; **verification** → `acceptance`; **multi-file review** → `code_tour`; **guided tours / reviews / presentation decks** → `slideshow` (each slide has `title`, optional `note`, and embedded `blocks[]`); **before/after visuals** → `compare`; **interactive mockups** → `html`.
  - Keep `markdown` blocks short (1–4 lines or tight callouts; set `frameless: true` for borderless prose); use `layout` (or per-block `width: "full" | "half"` and `column: "left" | "right"`) for grid arrangement rather than hiding substantive prose outside addressable blocks (so annotations anchor to blocks), and give a 1–2 sentence verdict in chat without restating the canvas.
- **Sub-tabs (`pages`)**: once the canvas grows beyond ~5–6 blocks (~2–3 screens) or mixes distinct artifacts (e.g. a plan + a UI mockup), organize it into sub-tabs via `pages: [{ id, title, layout?, blockIds }]` or `pageId` on `scratchpad_upsert_block`.

## When to use which tool

- **Create/replace the canvas**: `scratchpad_set({ title?, subtitle?, layout?, tasks?, blocks })`
  - **Prefer passing `layout`** (sanitized HTML/CSS with `<block id="..." />` slots) or per-block `width` / `column` for compact, readable multi-column canvases instead of a flat stack of bordered cards.
  - Keep **stable `id`s** on blocks, tasks, and options so user annotations and replies survive updates.
- **Incremental block updates**: `scratchpad_upsert_block({ block, ... })`, `scratchpad_remove_block({ blockId })`, and `scratchpad_checklist_status({ blockId, itemId, status })` — mutate a single block or checklist item without rewriting `layout` or sibling blocks.
- **Canonical tasks** (shared across `checklist`, `board`, and `timeline` blocks with `source: "tasks"`):
  - Always use `scratchpad_task_list`, `scratchpad_task_add`, `scratchpad_task_update`, and `scratchpad_task_remove` for single-task reads/writes instead of rewriting whole checklist/board blocks.
- **Comments & feedback**:
  - Call `scratchpad_read` when notified of unread annotations or manual user edits.
  - Use `scratchpad_comment` to start a thread on a block or on `__canvas__` (whole document).
  - Use `scratchpad_reply({ annotationId, body, resolve? })` to reply in-thread, or `scratchpad_resolve_annotation({ annotationIds, resolved: true, reply? })` to resolve one or more threads.
- **Sessions**: `scratchpad_session_list` and `scratchpad_session_access` inspect and manage sessions and agent access levels.

## CLI parity

Every capability is also exposed via the `scratchpad` CLI (`scratchpad --help`, `scratchpad <noun> --help`):
- `session`, `set`, `block` (`ls|get|set|check|pick|reorder|rm`), `slide` (`ls|get|add|update|reorder|rm`), `task`, `note`, `layout`, `edits`, `history`, `prefs`, `export`, `serve`, `mcp`.
- Supports `-s/--session`, `--json`, `-q/--quiet` (IDs only for piping), and `--file <path|->` (stdin).
