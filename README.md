# Scratchpad

A persistent, interactive agent+human canvas with 18 strongly-typed blocks, sanitized HTML/CSS layouts, Google Docs-style comment threads, in-place WYSIWYG editing, and per-machine preferences (`~/.config/scratchpad/prefs.json`).

## Packages

- **`packages/core` (`@arthurnw/scratchpad-core`)**: Zod schemas, SQLite store with revision history, edit-diff formatters, and `~/.config/scratchpad/prefs.json` persistence.
- **`packages/ui` (`@arthurnw/scratchpad-ui`)**: Host-agnostic React canvas, 18 blocks, themes, decoupled fonts + proportional scale, floating note composer, and side rail — driven by a `ScratchpadAdapter`.
- **`packages/cli` (`@arthurnw/scratchpad-cli`)**: Standalone HTTP + SSE server, Vite-built web UI, CLI, and stdio **MCP server** for Claude Code, Codex CLI, Pi, Cursor, and other coding agents.

## Usage (Standalone / MCP)

```sh
npm install
npm run build

# Run the standalone web UI
node packages/cli/src/cli.ts serve --port 4319 --session default

# Run as an MCP server (starts HTTP UI automatically alongside stdio MCP)
node packages/cli/src/cli.ts mcp --port 4319 --session default
```
