# Scratchpad — Agent Guidelines

## Golden Rule: Surgical API & CLI Ergonomics

Design the CLI and HTTP/MCP API as if they were built for human engineers before AI — with high ergonomics, strict composability, and zero whole-file round-trips.

- **Every capability must be exposed through both the CLI and HTTP API.** UI-only features should be the exception, not the default.
- **Surgical reads and writes.** Agents and scripts must be able to read, query, filter, and mutate any individual resource (a single block, task, note, layout, edit list, revision, or preference) without reading or rewriting the entire Scratchpad document.
- **Consistent `<noun> <verb>` grammar** (inspired by Superlogical's Rex CLI):
  - `session`, `block`, `task`, `note`, `layout`, `edits`, `history`, `prefs`, `serve`, `mcp`.
  - Provide `--help` / `-h` at every level (root, noun, verb) with clear usage lines.
- **Composable flags on every command:**
  - `-s, --session <id>` (defaults to `$SCRATCHPAD_SESSION` or `"default"`).
  - `--json` for stable, machine-readable JSON on stdout.
  - `-q, --quiet` to emit IDs only (one per line) for shell pipelines (`xargs`, `jq`, etc.).
  - `--file <path>` and `--file -` (stdin) for large payloads (HTML layouts, block JSON) — never require shell-escaping large blobs into flags.
- **Clear, actionable errors** on stderr with non-zero exit codes and a concrete `hint:` when a flag or subcommand is missing or wrong.

## Package Boundaries

- **`packages/core` (`@arthurnw/scratchpad-core`)**: Zod schemas, SQLite `ScratchpadStore` (with revision history), diff/chat formatters, and `ScratchpadPrefsStore`. Keep `schema.ts` and `format.ts` 100% browser-safe (no `node:*` imports).
- **`packages/ui` (`@arthurnw/scratchpad-ui`)**: Pure React UI driven exclusively by `ScratchpadAdapter`. Never import host-specific SDKs (such as `@get-bb/plugin-sdk`).
- **`packages/cli` (`@arthurnw/scratchpad-cli`)**: Local Hono HTTP + SSE server, stdio MCP server, standalone Vite SPA, and the `scratchpad` CLI.
- **Per-machine preferences** live at `~/.config/scratchpad/prefs.json` and are read/written directly through the adapter (shared across standalone CLI/web and any host adapter such as BB).

## Verification

Before committing changes:
```sh
npm run typecheck
npm test
npm run build
```
