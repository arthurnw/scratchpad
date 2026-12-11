#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ChecklistStatusSchema,
  ScratchpadBlockSchema,
  ScratchpadPrefsPatchSchema,
  ScratchpadTaskSchema,
  TaskPrioritySchema,
  ToneSchema,
  blockLabel,
  buildPortableSnapshot,
  formatAnchorLabel,
  renderExportHtml,
  slugifyFilename,
  summarizeDocumentForAgent,
  type ChecklistStatus,
  type TaskPriority,
  type Tone,
} from "@arthurnw/scratchpad-core";
import { z } from "zod";
import { runMcpServer } from "./mcp.ts";
import { createStandaloneContext, startHttpServer } from "./server.ts";

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | boolean>;
  multiFlags: Map<string, string[]>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  const multiFlags = new Map<string, string[]>();

  const pushMulti = (k: string, v: string) => {
    const cur = multiFlags.get(k) ?? [];
    cur.push(v);
    multiFlags.set(k, cur);
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        const k = arg.slice(2, eq);
        const v = arg.slice(eq + 1);
        flags.set(k, v === "true" ? true : v === "false" ? false : v);
        pushMulti(k, v);
      } else {
        const k = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && (next === "-" || !next.startsWith("-"))) {
          flags.set(k, next);
          pushMulti(k, next);
          i++;
        } else {
          flags.set(k, true);
        }
      }
    } else if (arg.startsWith("-") && arg.length === 2) {
      const short = arg[1];
      const map: Record<string, string> = {
        s: "session",
        q: "quiet",
        h: "help",
        f: "file",
        p: "port",
      };
      const k = map[short] ?? short;
      if (k === "quiet" || k === "help") {
        flags.set(k, true);
      } else if (i + 1 < argv.length) {
        const v = argv[++i];
        flags.set(k, v);
        pushMulti(k, v);
      } else {
        flags.set(k, true);
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags, multiFlags };
}

function strFlag(p: ParsedArgs, name: string): string | undefined {
  const v = p.flags.get(name);
  return typeof v === "string" ? v : undefined;
}

function boolFlag(p: ParsedArgs, name: string): boolean {
  return p.flags.get(name) === true;
}

function readInputText(p: ParsedArgs, inlineFlag = "data"): string {
  const inline = strFlag(p, inlineFlag);
  if (inline !== undefined) return inline;
  const file = strFlag(p, "file");
  if (file === "-" || boolFlag(p, "stdin")) {
    return fs.readFileSync(0, "utf8");
  }
  if (file) {
    return fs.readFileSync(file, "utf8");
  }
  fail(`Missing input. Pass --${inlineFlag} <value>, --file <path>, or --file - (stdin).`);
}

function fail(message: string, hint?: string): never {
  console.error(`scratchpad: ${message}`);
  if (hint) console.error(`hint: ${hint}`);
  process.exit(1);
}

function printJson(value: unknown) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

const ROOT_HELP = `scratchpad — persistent interactive canvas, task store, and MCP server

Usage:
  scratchpad <command> [subcommand] [flags]

Core commands:
  session   ls | show | clear | rm           Manage scratchpad sessions
  block     ls | get | set | rm              Inspect or mutate individual blocks
  task      ls | get | add | update | done | rm | reorder   Manage canonical tasks
  note      ls | get | add | reply | resolve | reopen | rm  Manage comment threads
  layout    get | set                        Read or replace HTML/CSS layout
  edits     ls | clear                       Inspect or clear pending user edits
  history   ls | restore                     Browse or restore prior revisions
  prefs     get | set                        Read or update ~/.config/scratchpad/prefs.json
  export    [-s SESSION] [-f OUT.html]       Export self-contained interactive HTML
  serve     [--port 4319] [-s SESSION]       Run local HTTP + SSE web UI server
  mcp       [--port 4319] [-s SESSION]       Run stdio MCP server (+ local web UI)

Shortcuts:
  ls        Alias for \`session ls\`
  show      Alias for \`session show\`
  set       Replace full document from --data / --file / stdin
  clear     Alias for \`session clear\`

Universal flags:
  -s, --session ID    Target session (default: $SCRATCHPAD_SESSION or "default")
  --json              Emit machine-readable JSON on stdout
  -q, --quiet         Print IDs only, one per line
  -h, --help          Show help for any command
`;

const parsed = parseArgs(process.argv.slice(2));
const [rawCmd, rawSub, ...restPos] = parsed.positionals;
const sessionId =
  strFlag(parsed, "session") ?? process.env.SCRATCHPAD_SESSION ?? "default";
const asJson = boolFlag(parsed, "json");
const quiet = boolFlag(parsed, "quiet");
const wantHelp = boolFlag(parsed, "help");

if (!rawCmd || (wantHelp && !rawSub && ["help", undefined].includes(rawCmd))) {
  console.log(ROOT_HELP);
  process.exit(0);
}

if (rawCmd === "help") {
  console.log(ROOT_HELP);
  process.exit(0);
}

if (rawCmd === "serve") {
  if (wantHelp) {
    console.log("Usage: scratchpad serve [--port 4319] [-s SESSION]");
    process.exit(0);
  }
  const port = Number(strFlag(parsed, "port") ?? "4319");
  const ctx = createStandaloneContext();
  const { url } = startHttpServer(ctx, port);
  console.log(`${url}/?session=${encodeURIComponent(sessionId)}`);
  await new Promise(() => undefined);
}

if (rawCmd === "mcp") {
  if (wantHelp) {
    console.log(
      [
        "Usage: scratchpad mcp [--port 4319] [-s SESSION] [--skip-if-env VAR]...",
        "",
        "Options:",
        "  --port <n>            Local web UI port (default: 4319)",
        "  -s, --session <id>    Default session ID",
        "  --skip-if-env <VAR>   Connect as a silent 0-tool no-op if ENV var is set (repeatable).",
        "                        Also honored when SCRATCHPAD_DISABLE_MCP=1.",
      ].join("\n"),
    );
    process.exit(0);
  }
  const port = Number(strFlag(parsed, "port") ?? "4319");
  const skipIfEnv = parsed.multiFlags.get("skip-if-env") ?? [];
  await runMcpServer({ port, sessionId, skipIfEnv });
  await new Promise<void>((resolve) => {
    process.stdin.on("end", () => resolve());
    process.stdin.on("close", () => resolve());
  });
  process.exit(0);
}

const ctx = createStandaloneContext();

// Normalize shortcuts
const cmd =
  rawCmd === "ls"
    ? "session"
    : rawCmd === "show" || rawCmd === "clear"
      ? "session"
      : rawCmd;
const sub =
  rawCmd === "ls"
    ? "ls"
    : rawCmd === "show"
      ? "show"
      : rawCmd === "clear"
        ? "clear"
        : rawSub;
const args =
  rawCmd === "ls" || rawCmd === "show" || rawCmd === "clear"
    ? [rawSub, ...restPos].filter((x): x is string => Boolean(x))
    : restPos;

try {
  switch (cmd) {
    case "session": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad session ls [--json] [-q]
  scratchpad session show [-s SESSION] [--json]
  scratchpad session clear [-s SESSION]
  scratchpad session rm <SESSION>`);
        break;
      }
      if (sub === "ls") {
        const list = ctx.store.listSessions();
        if (asJson) printJson(list);
        else if (quiet) {
          for (const s of list) console.log(s.id);
        } else if (list.length === 0) {
          console.log("No scratchpad sessions.");
        } else {
          for (const s of list) {
            console.log(
              `${s.id}\t${s.title}\t${s.blockCount} blocks\t${s.taskCount} tasks\t${s.openNoteCount} notes\trev ${s.revision}`,
            );
          }
        }
        break;
      }
      if (sub === "show") {
        const target = args[0] ?? sessionId;
        const doc = ctx.store.get(target);
        if (asJson) printJson(doc);
        else if (!doc) console.log(`No scratchpad for session "${target}".`);
        else console.log(summarizeDocumentForAgent(doc));
        break;
      }
      if (sub === "clear" || sub === "rm") {
        const target = args[0] ?? sessionId;
        const deleted = ctx.store.delete(target);
        if (asJson) printJson({ ok: true, deleted, sessionId: target });
        else console.log(deleted ? `Cleared "${target}".` : `No scratchpad "${target}".`);
        break;
      }
      fail(`Unknown session subcommand "${sub}".`, "Run `scratchpad session --help`.");
    }

    case "set": {
      if (wantHelp) {
        console.log("Usage: scratchpad set [-s SESSION] (--data '<json>' | --file <path|->) [--json]");
        break;
      }
      const raw = readInputText(parsed, "data");
      const payload = z
        .object({
          title: z.string().min(1).max(200).optional(),
          subtitle: z.string().max(400).optional(),
          layout: z.string().max(200_000).nullable().optional(),
          tasks: z.array(ScratchpadTaskSchema).max(500).optional(),
          blocks: z.array(ScratchpadBlockSchema).max(100).default([]),
          clearAnnotations: z.boolean().optional(),
        })
        .parse(JSON.parse(raw));
      const doc = ctx.store.setDoc(sessionId, payload);
      if (asJson) printJson(doc);
      else console.log(`Updated "${doc.title}" (rev ${doc.revision}, ${doc.blocks.length} blocks, ${doc.tasks.length} tasks).`);
      break;
    }

    case "block": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad block ls [-s SESSION] [--json] [-q]
  scratchpad block get <BLOCK_ID> [-s SESSION] [--json]
  scratchpad block set <BLOCK_ID> [-s SESSION] (--data '<json>' | --file <path|->)
  scratchpad block rm <BLOCK_ID> [-s SESSION]`);
        break;
      }
      const doc = ctx.store.get(sessionId);
      if (sub === "ls") {
        const blocks = doc?.blocks ?? [];
        if (asJson) printJson(blocks);
        else if (quiet) {
          for (const b of blocks) console.log(b.id);
        } else if (blocks.length === 0) {
          console.log("No blocks.");
        } else {
          for (const b of blocks) {
            console.log(`${b.id}\t${b.type}\t${b.title ?? ""}`);
          }
        }
        break;
      }
      if (sub === "get") {
        const blockId = args[0];
        if (!blockId) fail("Missing <BLOCK_ID>.");
        const block = doc?.blocks.find((b) => b.id === blockId);
        if (!block) fail(`Block "${blockId}" not found.`);
        printJson(block);
        break;
      }
      if (sub === "set") {
        const blockId = args[0];
        if (!blockId) fail("Missing <BLOCK_ID>.");
        const raw = JSON.parse(readInputText(parsed, "data"));
        const block = ScratchpadBlockSchema.parse({ ...raw, id: blockId });
        const updated = ctx.store.upsertBlock(sessionId, {
          block,
          position: strFlag(parsed, "position") as "start" | "end" | undefined,
          afterBlockId: strFlag(parsed, "after"),
        });
        if (asJson) printJson(block);
        else console.log(`Upserted ${block.type} block "${block.id}" (rev ${updated.revision}).`);
        break;
      }
      if (sub === "rm") {
        const blockId = args[0];
        if (!blockId) fail("Missing <BLOCK_ID>.");
        const updated = ctx.store.removeBlock(sessionId, blockId);
        if (!updated) fail("No scratchpad for this session.");
        if (asJson) printJson({ ok: true, blockId, revision: updated.revision });
        else console.log(`Removed block "${blockId}" (rev ${updated.revision}).`);
        break;
      }
      fail(`Unknown block subcommand "${sub}".`, "Run `scratchpad block --help`.");
    }

    case "task": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad task ls [-s SESSION] [--status todo,in_progress] [--tag TAG] [--priority low|medium|high] [--search Q] [--json] [-q]
  scratchpad task get <TASK_ID> [-s SESSION] [--json]
  scratchpad task add <TITLE> [-s SESSION] [--id ID] [--status STATUS] [--tag TAG] [--priority P] [--due TEXT] [--detail TEXT] [--json] [-q]
  scratchpad task update <TASK_ID> [-s SESSION] [--title T] [--status S] [--tag T] [--column C] [--priority P] [--due D] [--detail D] [--json]
  scratchpad task done <TASK_ID> [-s SESSION]
  scratchpad task rm <TASK_ID> [-s SESSION]
  scratchpad task reorder <ID1> <ID2> ... [-s SESSION]`);
        break;
      }
      if (sub === "ls") {
        const statusRaw = strFlag(parsed, "status");
        const status = statusRaw
          ? statusRaw
              .split(",")
              .map((s) => ChecklistStatusSchema.parse(s.trim()))
          : undefined;
        const priorityRaw = strFlag(parsed, "priority");
        const priority = priorityRaw
          ? TaskPrioritySchema.parse(priorityRaw)
          : undefined;
        const tasks = ctx.store.listTasks(sessionId, {
          status,
          tag: strFlag(parsed, "tag"),
          priority,
          search: strFlag(parsed, "search"),
        });
        if (asJson) printJson(tasks);
        else if (quiet) {
          for (const t of tasks) console.log(t.id);
        } else if (tasks.length === 0) {
          console.log("No matching tasks.");
        } else {
          for (const t of tasks) {
            const meta = [t.priority ? `p:${t.priority}` : null, t.tag ? `#${t.tag}` : null, t.dueAt]
              .filter(Boolean)
              .join(" ");
            console.log(`${t.id}\t[${t.status}]\t${t.title}${meta ? `\t${meta}` : ""}`);
          }
        }
        break;
      }
      if (sub === "get") {
        const taskId = args[0];
        if (!taskId) fail("Missing <TASK_ID>.");
        const task = ctx.store.listTasks(sessionId).find((t) => t.id === taskId);
        if (!task) fail(`Task "${taskId}" not found.`);
        printJson(task);
        break;
      }
      if (sub === "add") {
        const title = args.join(" ").trim() || strFlag(parsed, "title");
        if (!title) fail("Missing task title.");
        const statusRaw = strFlag(parsed, "status");
        const priorityRaw = strFlag(parsed, "priority");
        const toneRaw = strFlag(parsed, "tone");
        const { task } = ctx.store.addTask(
          sessionId,
          {
            id: strFlag(parsed, "id"),
            title,
            detail: strFlag(parsed, "detail"),
            status: statusRaw ? ChecklistStatusSchema.parse(statusRaw) : undefined,
            column: strFlag(parsed, "column"),
            tag: strFlag(parsed, "tag"),
            tone: toneRaw ? ToneSchema.parse(toneRaw) : undefined,
            dueAt: strFlag(parsed, "due"),
            priority: priorityRaw ? TaskPrioritySchema.parse(priorityRaw) : undefined,
          },
          true,
        );
        if (asJson) printJson(task);
        else if (quiet) console.log(task.id);
        else console.log(`${task.id}\t[${task.status}]\t${task.title}`);
        break;
      }
      if (sub === "done") {
        const taskId = args[0];
        if (!taskId) fail("Missing <TASK_ID>.");
        const updated = ctx.store.updateTask(sessionId, taskId, { status: "done" }, true);
        const task = updated.tasks.find((t) => t.id === taskId);
        if (asJson) printJson(task);
        else if (quiet) console.log(taskId);
        else console.log(`Marked "${task?.title ?? taskId}" done.`);
        break;
      }
      if (sub === "update") {
        const taskId = args[0];
        if (!taskId) fail("Missing <TASK_ID>.");
        const statusRaw = strFlag(parsed, "status");
        const priorityRaw = strFlag(parsed, "priority");
        const toneRaw = strFlag(parsed, "tone");
        const updated = ctx.store.updateTask(
          sessionId,
          taskId,
          {
            title: strFlag(parsed, "title"),
            detail: strFlag(parsed, "detail"),
            status: statusRaw ? (ChecklistStatusSchema.parse(statusRaw) as ChecklistStatus) : undefined,
            column: strFlag(parsed, "column"),
            tag: strFlag(parsed, "tag"),
            tone: toneRaw ? (ToneSchema.parse(toneRaw) as Tone) : undefined,
            dueAt: strFlag(parsed, "due"),
            priority: priorityRaw ? (TaskPrioritySchema.parse(priorityRaw) as TaskPriority) : undefined,
          },
          true,
        );
        const task = updated.tasks.find((t) => t.id === taskId);
        if (asJson) printJson(task);
        else console.log(`Updated ${taskId} (rev ${updated.revision}).`);
        break;
      }
      if (sub === "rm") {
        const taskId = args[0];
        if (!taskId) fail("Missing <TASK_ID>.");
        const updated = ctx.store.removeTask(sessionId, taskId, true);
        if (asJson) printJson({ ok: true, taskId, revision: updated.revision });
        else console.log(`Removed task "${taskId}".`);
        break;
      }
      if (sub === "reorder") {
        if (args.length === 0) fail("Provide task IDs in desired order.");
        const updated = ctx.store.reorderTasks(sessionId, args, true);
        if (asJson) printJson(updated.tasks);
        else console.log(`Reordered ${updated.tasks.length} tasks (rev ${updated.revision}).`);
        break;
      }
      fail(`Unknown task subcommand "${sub}".`, "Run `scratchpad task --help`.");
    }

    case "note": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad note ls [-s SESSION] [--status open|done|all] [--block ID] [--author user|agent] [--json] [-q]
  scratchpad note get <NOTE_ID> [-s SESSION] [--json]
  scratchpad note add <BODY> [-s SESSION] [--block __canvas__] [--quote TEXT] [--author agent|user] [--json] [-q]
  scratchpad note reply <NOTE_ID> <BODY> [-s SESSION] [--resolve] [--author agent|user] [--json]
  scratchpad note resolve <NOTE_ID> [-s SESSION] [--reply TEXT]
  scratchpad note reopen <NOTE_ID> [-s SESSION]
  scratchpad note rm <NOTE_ID> [-s SESSION]`);
        break;
      }
      const doc = ctx.store.get(sessionId);
      if (sub === "ls") {
        const status = strFlag(parsed, "status") ?? "open";
        const block = strFlag(parsed, "block");
        const author = strFlag(parsed, "author");
        const blocksById = new Map((doc?.blocks ?? []).map((b) => [b.id, b]));
        const notes = (doc?.annotations ?? []).filter((a) => {
          if (status === "open" && a.resolved) return false;
          if (status === "done" && !a.resolved) return false;
          if (block && a.blockId !== block) return false;
          if (author && a.author !== author) return false;
          return true;
        });
        if (asJson) printJson(notes);
        else if (quiet) {
          for (const n of notes) console.log(n.id);
        } else if (notes.length === 0) {
          console.log("No matching notes.");
        } else {
          for (const n of notes) {
            const target = blockLabel(blocksById.get(n.blockId), n.blockId);
            const anchor = formatAnchorLabel(n.anchor);
            console.log(
              `${n.id}\t[${n.resolved ? "done" : "open"}]\t[${target}${anchor ? ` — ${anchor}` : ""}]\t(${n.author}) ${n.body}`,
            );
          }
        }
        break;
      }
      if (sub === "get") {
        const noteId = args[0];
        if (!noteId) fail("Missing <NOTE_ID>.");
        const note = doc?.annotations.find((a) => a.id === noteId);
        if (!note) fail(`Note "${noteId}" not found.`);
        printJson(note);
        break;
      }
      if (sub === "add") {
        const body = args.join(" ").trim() || strFlag(parsed, "body");
        if (!body) fail("Missing note body.");
        const quote = strFlag(parsed, "quote");
        const author = (strFlag(parsed, "author") ?? "agent") as "user" | "agent";
        const updated = ctx.store.addAnnotation(sessionId, {
          blockId: strFlag(parsed, "block") ?? "__canvas__",
          body,
          anchor: quote ? { kind: "quote", quote } : undefined,
          author,
        });
        const added = updated.annotations[updated.annotations.length - 1];
        if (asJson) printJson(added);
        else if (quiet) console.log(added.id);
        else console.log(`Added note ${added.id}.`);
        break;
      }
      if (sub === "reply") {
        const noteId = args[0];
        const body = args.slice(1).join(" ").trim() || strFlag(parsed, "body");
        if (!noteId || !body) fail("Usage: scratchpad note reply <NOTE_ID> <BODY>");
        const author = (strFlag(parsed, "author") ?? "agent") as "user" | "agent";
        const resolve = boolFlag(parsed, "resolve");
        const updated = resolve
          ? ctx.store.resolveAnnotation(sessionId, noteId, true, author === "agent", body)
          : ctx.store.replyToAnnotation(sessionId, noteId, { body, author });
        const note = updated.annotations.find((a) => a.id === noteId);
        if (asJson) printJson(note);
        else console.log(`Replied to ${noteId}${resolve ? " (resolved)" : ""}.`);
        break;
      }
      if (sub === "resolve" || sub === "reopen") {
        const noteId = args[0];
        if (!noteId) fail("Missing <NOTE_ID>.");
        const resolved = sub === "resolve";
        const updated = ctx.store.resolveAnnotation(
          sessionId,
          noteId,
          resolved,
          true,
          strFlag(parsed, "reply"),
        );
        const note = updated.annotations.find((a) => a.id === noteId);
        if (asJson) printJson(note);
        else console.log(`${resolved ? "Resolved" : "Reopened"} ${noteId}.`);
        break;
      }
      if (sub === "rm") {
        const noteId = args[0];
        if (!noteId) fail("Missing <NOTE_ID>.");
        ctx.store.deleteAnnotation(sessionId, noteId);
        if (asJson) printJson({ ok: true, noteId });
        else console.log(`Deleted note ${noteId}.`);
        break;
      }
      fail(`Unknown note subcommand "${sub}".`, "Run `scratchpad note --help`.");
    }

    case "layout": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad layout get [-s SESSION]
  scratchpad layout set [-s SESSION] (--data '<html>' | --file <path|->)`);
        break;
      }
      if (sub === "get") {
        const doc = ctx.store.get(sessionId);
        if (asJson) printJson({ layout: doc?.layout ?? null });
        else process.stdout.write(`${doc?.layout ?? ""}\n`);
        break;
      }
      if (sub === "set") {
        const html = readInputText(parsed, "data");
        const updated = ctx.store.updateLayout(sessionId, html, {
          summary: "Updated layout via CLI",
        });
        if (asJson) printJson({ ok: true, revision: updated.revision });
        else console.log(`Updated layout (rev ${updated.revision}).`);
        break;
      }
      fail(`Unknown layout subcommand "${sub}".`);
    }

    case "edits": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad edits ls [-s SESSION] [--json]
  scratchpad edits clear [-s SESSION]`);
        break;
      }
      if (sub === "ls") {
        const edits = ctx.store.get(sessionId)?.pendingEdits ?? [];
        if (asJson) printJson(edits);
        else if (edits.length === 0) console.log("No pending edits.");
        else {
          for (const e of edits) console.log(`${e.id}\t[${e.target}]\t${e.summary}`);
        }
        break;
      }
      if (sub === "clear") {
        ctx.store.clearPendingEdits(sessionId);
        if (asJson) printJson({ ok: true });
        else console.log("Cleared pending edits.");
        break;
      }
      fail(`Unknown edits subcommand "${sub}".`);
    }

    case "history": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad history ls [-s SESSION] [--json] [-q]
  scratchpad history restore <REV> [-s SESSION] [--json]`);
        break;
      }
      if (sub === "ls") {
        const revs = ctx.store.listRevisions(sessionId);
        if (asJson) printJson(revs);
        else if (quiet) {
          for (const r of revs) console.log(r.revision);
        } else if (revs.length === 0) {
          console.log("No revisions.");
        } else {
          for (const r of revs) {
            console.log(`rev ${r.revision}\t${r.title}\t${r.blockCount} blocks\t${r.updatedAt}`);
          }
        }
        break;
      }
      if (sub === "restore") {
        const rev = Number(args[0]);
        if (!Number.isInteger(rev) || rev < 1) fail("Provide a valid revision number.");
        const restored = ctx.store.restoreRevision(sessionId, rev);
        if (asJson) printJson(restored);
        else console.log(`Restored rev ${rev} (now rev ${restored.revision}).`);
        break;
      }
      fail(`Unknown history subcommand "${sub}".`);
    }

    case "prefs": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad prefs get [--json]
  scratchpad prefs set [--theme paper|light|midnight|match] [--notes sidebar|inline|popover] [--auto-notify true|false] [--rail-width N] [--font-heading ID] [--font-body ID] [--font-mono ID] [--scale 0.85..1.4] [--json]`);
        break;
      }
      if (sub === "get") {
        printJson(ctx.prefs.get());
        break;
      }
      if (sub === "set") {
        const fontsPatch: Record<string, unknown> = {};
        if (strFlag(parsed, "font-heading")) fontsPatch.heading = strFlag(parsed, "font-heading");
        if (strFlag(parsed, "font-body")) fontsPatch.body = strFlag(parsed, "font-body");
        if (strFlag(parsed, "font-mono")) fontsPatch.mono = strFlag(parsed, "font-mono");
        if (strFlag(parsed, "scale")) fontsPatch.scale = Number(strFlag(parsed, "scale"));

        const patch = ScratchpadPrefsPatchSchema.parse({
          ...(strFlag(parsed, "theme") ? { theme: strFlag(parsed, "theme") } : {}),
          ...(strFlag(parsed, "notes") ? { annotationMode: strFlag(parsed, "notes") } : {}),
          ...(parsed.flags.has("auto-notify")
            ? { autoNotify: parsed.flags.get("auto-notify") === true || parsed.flags.get("auto-notify") === "true" }
            : {}),
          ...(strFlag(parsed, "rail-width")
            ? { railWidth: Number(strFlag(parsed, "rail-width")) }
            : {}),
          ...(Object.keys(fontsPatch).length > 0 ? { fonts: fontsPatch } : {}),
        });
        const updated = ctx.prefs.update(patch);
        printJson(updated);
        break;
      }
      fail(`Unknown prefs subcommand "${sub}".`);
    }

    case "export": {
      if (wantHelp) {
        console.log(`Usage:
  scratchpad export [-s SESSION] [-f OUT.html] [--no-notes]`);
        break;
      }
      const doc = ctx.store.get(sessionId);
      if (!doc) fail(`No scratchpad for session "${sessionId}".`);
      const hereDir = path.dirname(fileURLToPath(import.meta.url));
      const templatePath = path.resolve(
        hereDir,
        "../../core/assets/export-template.html",
      );
      if (!fs.existsSync(templatePath)) {
        fail("Export template not built yet.", "Run `npm run build` in the scratchpad repo.");
      }
      const includeAnnotations = !boolFlag(parsed, "no-notes");
      const snapshot = await buildPortableSnapshot(doc, ctx.prefs.get(), {
        includeAnnotations,
      });
      const html = renderExportHtml(fs.readFileSync(templatePath, "utf8"), snapshot);
      const outFile = strFlag(parsed, "file") ?? slugifyFilename(doc.title);
      if (outFile === "-") {
        process.stdout.write(html);
      } else {
        fs.writeFileSync(outFile, html, "utf8");
        if (asJson) printJson({ ok: true, file: path.resolve(outFile), bytes: Buffer.byteLength(html) });
        else console.log(`Exported ${outFile} (${Math.round(Buffer.byteLength(html) / 1024)} KB)`);
      }
      break;
    }

    default:
      fail(`Unknown command "${rawCmd}".`, "Run `scratchpad --help`.");
  }
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
