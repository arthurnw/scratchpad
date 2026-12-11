# Scratchpad

> **TL;DR:** Scratchpad is a live collaborative canvas for you and your agent. It pairs structured blocks and two-way state with custom HTML/CSS/JS so updates stay fast and surgical without giving up layout or mockup freedom.

Built with 18 strongly-typed interactive blocks, canonical multi-view tasks (`Checklist`, `Board`, `Timeline`), multi-page sub-tabs, Google Docs-style threaded comments with screenshot paste, in-place WYSIWYG editing, a private human-only `Notes` pad, offline single-file HTML export, and per-machine preferences (`~/.config/scratchpad/prefs.json`).

![Scratchpad Overview Canvas — rounded Mermaid architecture diagram with threaded comments side rail](docs/screenshots/overview-canvas.png)

## When to use Scratchpad

Scratchpad is designed to sit alongside your existing tools rather than replace them. Pick the surface that matches the lifespan and shape of the work:

| Surface | Good for | Reach for it when… | Best examples |
|---|---|---|---|
| **Scratchpad** | Living, two-way working surfaces | An artifact outgrows a chat message, needs to evolve in place across turns, or benefits from structured two-way state without rewriting a whole file | Living plans & multi-view task boards, architecture diagrams, weighted decision matrices, interactive UI mockups, multi-file walkthroughs |
| **Chat / inline UI** | Quick, point-in-time answers | A response fits comfortably inside the conversation stream and you just want to read and move on | Test output, build logs, a single chart or metric, short explanations, one-off questions |
| **Claude Artifacts** | Hosted, shareable deliverables | You want a hosted link for teammates to view or remix, or a mini-app backed by Claude's API | Team-facing docs/decks, shareable interactive demos, Claude-powered mini-apps |

### Why typed blocks?

- **Surgical updates, low token spend:** mutating one task (`scratchpad_task_update`) or one block (`scratchpad_upsert_block`) takes a few dozen tokens instead of reading and rewriting an entire file.
- **Two-way state out of the box:** task toggles, Kanban drags, decision weight sliders, form inputs, and variant picks sync back as structured diffs — no hand-rolled persistence or prose parsing.
- **Multi-view projections:** one canonical `tasks[]` list renders live as a Checklist, Kanban Board, and Timeline simultaneously.
- **Full HTML/CSS/JS escape hatch:** reach for an `html` block (on its own full-bleed sub-tab) whenever you want an interactive UI mockup, and export just that mockup as standalone HTML anytime.

### Interactive HTML Mockups & Sub-Tabs

![Full-bleed interactive Agent Control Room HTML mockup on its own sub-tab](docs/screenshots/mockup-subtab.png)

### Private `Notes` Pad

A TipTap WYSIWYG scratchpad with Markdown shortcuts (`#` headings, `- ` bullets, `[] ` nested checklists) stored in its own table — completely hidden from agents so you can jot down ideas, backlog prompts, or personal todos without getting overwritten.

![Private human-only Notes WYSIWYG pad](docs/screenshots/notes-pad.png)

## Packages

- **`packages/core` (`@arthurnw/scratchpad-core`)**: Zod schemas, SQLite store with 25-revision history, edit-diff formatters, media helpers, portable HTML export serializer, and `~/.config/scratchpad/prefs.json` persistence.
- **`packages/ui` (`@arthurnw/scratchpad-ui`)**: Host-agnostic React canvas, 18 blocks, themes (`Paper`, `Light`, `Midnight`, `Match Host`), decoupled fonts + proportional scale, floating note composer, side rail, and private `Notes` editor — driven by a `ScratchpadAdapter`.
- **`packages/cli` (`@arthurnw/scratchpad-cli`)**: Local Hono HTTP + SSE server, Vite web UI, offline HTML export template, `<noun> <verb>` CLI (`session`, `block`, `task`, `note`, `layout`, `edits`, `history`, `prefs`, `export`, `serve`, `mcp`), and stdio **MCP server**.

## Usage (Standalone / MCP)

```sh
npm install
npm run build

# Run the standalone web UI
node packages/cli/src/cli.ts serve --port 4319 --session default

# Run as an MCP server (auto-starts the local web UI alongside stdio MCP)
node packages/cli/src/cli.ts mcp --port 4319 --session default
```

### Add to Claude Code CLI

```sh
claude mcp add --scope user scratchpad -- \
  node /path/to/scratchpad/packages/cli/src/cli.ts mcp
```

If you also run Claude Code inside a host that already embeds Scratchpad natively, pass `--skip-if-env <ENV_VAR>` (repeatable) or set `SCRATCHPAD_DISABLE_MCP=1` in that host so the standalone MCP server connects as a silent 0-tool no-op with zero duplicate tools.

## License

MIT
