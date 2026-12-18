#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AnnotationAnchorSchema,
  ChecklistStatusSchema,
  ScratchpadBlockSchema,
  ScratchpadPrefsPatchSchema,
  ScratchpadTaskSchema,
  SessionAccessModeSchema,
  SessionAccessRequestStatusSchema,
  SessionGrantAccessSchema,
  SlideChildBlockSchema,
  SlideshowSlideSchema,
  TaskPrioritySchema,
  ToneSchema,
  blockLabel,
  buildPortableSnapshot,
  findBlockById,
  formatAnchorLabel,
  formatPendingUserUpdatesNotice,
  renderExportHtml,
  slugifyFilename,
  summarizeDocumentForAgent,
  type AnnotationAnchor,
  type ChecklistStatus,
  type SessionGrantAccess,
  type TaskPriority,
  type Tone,
} from "@arthurnw/scratchpad-core";
import { z } from "zod";
import { detectCallerFromEnv, resolvePermissionMode } from "./caller.ts";
import { runMcpServer } from "./mcp.ts";
import {
  clearServerInfo,
  createStandaloneContext,
  defaultDataDir,
  ensureHttpServer,
  probeHttpServer,
  readServerInfo,
  startHttpServer,
  writeServerInfo,
} from "./server.ts";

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
  session   ls | show | meta | mode | grant | revoke | request | requests | approve | deny | clear | rm
  block     ls | get | set | pick | rm       Inspect or mutate individual blocks
  slide     ls | get | add | update | rm | reorder   Manage slides in a slideshow block
  task      ls | get | add | update | done | rm | reorder   Manage canonical tasks
  note      ls | get | add | edit | reply | resolve | reopen | rm  Manage comment threads
  layout    get | set                        Read or replace HTML/CSS layout
  edits     ls | clear                       Inspect or clear pending user edits
  history   ls | restore                     Browse or restore prior revisions
  prefs     get | set                        Read or update ~/.config/scratchpad/prefs.json
  export    [-s SESSION] [-f OUT.html]       Export self-contained interactive HTML
  serve     [status | stop] [--port 4319] [-s SESSION] [--permission-mode read-only|private|open]
  mcp       [--port 4319] [-s SESSION] [--permission-mode read-only|private|open] [--no-daemon]

Shortcuts:
  ls        Alias for \`session ls\`
  show      Alias for \`session show\`
  set       Replace full document from --data / --file / stdin
  clear     Alias for \`session clear\`

Universal flags:
  -s, --session ID        Target session (default: $SCRATCHPAD_SESSION or "default")
  --caller ID             Caller identity (default: $SCRATCHPAD_CALLER or auto-detected agent env)
  --permission-mode MODE  Default access mode for new sessions: read-only | private | open
  --json                  Emit machine-readable JSON on stdout
  -q, --quiet             Print IDs only, one per line
  -h, --help              Show help for any command
`;

const parsed = parseArgs(process.argv.slice(2));
const [rawCmd, rawSub, ...restPos] = parsed.positionals;
const explicitSessionId =
  strFlag(parsed, "session") ?? process.env.SCRATCHPAD_SESSION;
const sessionId = explicitSessionId ?? "default";
const detectedCaller = detectCallerFromEnv(strFlag(parsed, "caller"));
const callerId = detectedCaller.caller;
const callerAgent = detectedCaller.agent;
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
    console.log(
      [
        "Usage:",
        "  scratchpad serve [--port 4319] [-s SESSION] [--permission-mode MODE] [-d|--daemon]",
        "  scratchpad serve start|restart|status|stop [--port 4319] [--json]",
        "",
        "Options:",
        "  --port <n>               Local web UI port (default: 4319)",
        "  -s, --session <id>       Default session ID to print in the URL",
        "  --permission-mode <mode> Default mode for new sessions: read-only | private | open",
        "  -d, --daemon             Detach into a background daemon and return immediately",
      ].join("\n"),
    );
    process.exit(0);
  }

  const dataDir = defaultDataDir();
  const savedInfo = readServerInfo(dataDir);
  const port = Number(strFlag(parsed, "port") ?? savedInfo?.port ?? "4319");

  if (rawSub === "status") {
    const probe = await probeHttpServer(port);
    const running =
      probe.status === "scratchpad" &&
      path.resolve(probe.dataDir ?? "") === path.resolve(dataDir);
    const info = running
      ? {
          running: true,
          pid: probe.pid ?? savedInfo?.pid ?? null,
          port,
          url: `http://127.0.0.1:${port}`,
          dataDir,
        }
      : { running: false, pid: null, port, url: null, dataDir };
    if (asJson) {
      printJson(info);
    } else if (info.running) {
      console.log(`Scratchpad server running at ${info.url} (pid ${info.pid ?? "unknown"})`);
    } else {
      console.log(`Scratchpad server is not running on port ${port}.`);
    }
    process.exit(0);
  }

  async function stopRunningServer(): Promise<boolean> {
    const probe = await probeHttpServer(port);
    if (
      probe.status === "scratchpad" &&
      path.resolve(probe.dataDir ?? "") === path.resolve(dataDir)
    ) {
      let stopped = false;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/internal/shutdown`, {
          method: "POST",
          signal: AbortSignal.timeout(1000),
        });
        stopped = res.ok;
      } catch {
        // fall back to SIGTERM
      }
      if (!stopped && probe.pid) {
        try {
          process.kill(probe.pid, "SIGTERM");
          stopped = true;
        } catch {
          // ignore
        }
      }
      clearServerInfo(dataDir, probe.pid);
      for (let i = 0; i < 20; i++) {
        const check = await probeHttpServer(port);
        if (check.status === "unreachable") break;
        await new Promise((r) => setTimeout(r, 50));
      }
      return stopped;
    }
    clearServerInfo(dataDir);
    return false;
  }

  if (rawSub === "stop") {
    const probe = await probeHttpServer(port);
    const wasRunning =
      probe.status === "scratchpad" &&
      path.resolve(probe.dataDir ?? "") === path.resolve(dataDir);
    const stopped = await stopRunningServer();
    if (!wasRunning) {
      console.log(`No Scratchpad server running on port ${port}.`);
      process.exit(0);
    }
    console.log(
      stopped
        ? `Stopped Scratchpad server on port ${port}.`
        : `Could not stop Scratchpad server on port ${port}.`,
    );
    process.exit(stopped ? 0 : 1);
  }

  const isDaemonChild = process.env.SCRATCHPAD_DAEMON_CHILD === "1";
  const wantDetach =
    !isDaemonChild &&
    (rawSub === "start" ||
      rawSub === "restart" ||
      boolFlag(parsed, "daemon") ||
      boolFlag(parsed, "d"));

  if (wantDetach) {
    if (rawSub === "restart") {
      await stopRunningServer();
    }
    const defaultAccessMode = resolvePermissionMode(
      strFlag(parsed, "permission-mode"),
    );
    const ctx = createStandaloneContext({ dataDir, defaultAccessMode });
    const res = await ensureHttpServer(ctx, {
      port,
      daemon: true,
      defaultAccessMode,
    });
    try {
      ctx.db.close();
    } catch {
      // ignore
    }
    if (res.mode === "in-process") {
      await res.close?.();
      fail(
        `Could not start background Scratchpad daemon on port ${port}.`,
        `Try a different port with --port <n> or run \`scratchpad serve\` in the foreground to see errors.`,
      );
    }
    const info = readServerInfo(dataDir);
    if (asJson) {
      printJson({
        running: true,
        mode: res.mode,
        pid: info?.pid ?? null,
        port: res.port,
        url: res.url,
        dataDir,
      });
    } else {
      console.log(
        `${res.url}/?session=${encodeURIComponent(sessionId)} (${res.mode === "reused" ? "already running" : "started daemon"}, pid ${info?.pid ?? "unknown"})`,
      );
    }
    process.exit(0);
  }

  const isDaemon = boolFlag(parsed, "daemon") || isDaemonChild;
  const defaultAccessMode = resolvePermissionMode(strFlag(parsed, "permission-mode"));
  const ctx = createStandaloneContext({ dataDir, defaultAccessMode });
  let closed = false;
  let srvClose: (() => Promise<void>) | null = null;
  const shutdown = () => {
    if (closed) return;
    closed = true;
    clearServerInfo(ctx.dataDir, process.pid);
    void (srvClose ? srvClose() : Promise.resolve()).finally(() => {
      try {
        ctx.db.close();
      } catch {
        // ignore
      }
      process.exit(0);
    });
  };

  let srv: Awaited<ReturnType<typeof startHttpServer>>;
  try {
    srv = await startHttpServer(ctx, port, { onShutdown: shutdown });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "EADDRINUSE") {
      const probe = await probeHttpServer(port);
      if (
        probe.status === "scratchpad" &&
        path.resolve(probe.dataDir ?? "") === path.resolve(ctx.dataDir)
      ) {
        if (isDaemon) {
          process.exit(0);
        }
        console.log(
          `http://127.0.0.1:${port}/?session=${encodeURIComponent(sessionId)} (already running, pid ${probe.pid ?? "unknown"})`,
        );
        process.exit(0);
      }
      fail(
        `Port ${port} is already in use by another process.`,
        `Pass --port <other-port> (e.g. --port 4320) or stop the process using port ${port}.`,
      );
    }
    throw err;
  }

  srvClose = srv.close;
  writeServerInfo(ctx.dataDir, {
    pid: process.pid,
    port: srv.port,
    url: srv.url,
    dataDir: ctx.dataDir,
    startedAt: Date.now(),
  });

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  if (isDaemon) {
    // Exit cleanly if the dataDir disappears (e.g. ephemeral test workspace cleanup).
    const watchTimer = setInterval(() => {
      if (!fs.existsSync(ctx.dataDir)) {
        shutdown();
      }
    }, 15_000);
    watchTimer.unref();
  } else {
    console.log(`${srv.url}/?session=${encodeURIComponent(sessionId)}`);
  }

  await new Promise(() => undefined);
}

if (rawCmd === "mcp") {
  if (wantHelp) {
    console.log(
      [
        "Usage: scratchpad mcp [--port 4319] [-s SESSION] [--permission-mode MODE] [--caller ID] [--no-daemon] [--skip-if-env VAR]...",
        "",
        "Options:",
        "  --port <n>               Local web UI port (default: 4319)",
        "  -s, --session <id>       Pin a specific default session ID (default: unique per agent session)",
        "  --caller <id>            Caller identity for session ownership/grants",
        "  --permission-mode <mode> Default mode for new sessions: read-only | private | open (default: read-only)",
        "  --no-daemon              Run the web UI in-process instead of spawning a shared background daemon",
        "  --skip-if-env <VAR>      Connect as a silent 0-tool no-op if ENV var is set (repeatable).",
        "                           Also honored when SCRATCHPAD_DISABLE_MCP=1.",
      ].join("\n"),
    );
    process.exit(0);
  }
  const port = Number(strFlag(parsed, "port") ?? "4319");
  const skipIfEnv = parsed.multiFlags.get("skip-if-env") ?? [];
  const defaultAccessMode = resolvePermissionMode(strFlag(parsed, "permission-mode"));
  const noDaemon = boolFlag(parsed, "no-daemon");
  await runMcpServer({
    port,
    sessionId: explicitSessionId,
    skipIfEnv,
    caller: strFlag(parsed, "caller"),
    defaultAccessMode,
    daemon: !noDaemon,
  });
  await new Promise<void>((resolve) => {
    process.stdin.on("end", () => resolve());
    process.stdin.on("close", () => resolve());
  });
  process.exit(0);
}

const defaultAccessMode = resolvePermissionMode(strFlag(parsed, "permission-mode"));
const ctx = createStandaloneContext({ defaultAccessMode });

function requireAccess(targetSession: string, required: SessionGrantAccess) {
  const check = ctx.store.checkAccess(targetSession, callerId, required);
  if (!check.allowed) {
    fail(
      check.reason ?? `Access denied for session "${targetSession}".`,
      `Request access with \`scratchpad session request ${targetSession} --access ${required}\`, or have the owner grant it with \`scratchpad session grant ${targetSession} --to ${callerId ?? "<caller>"} --access ${required}\`.`,
    );
  }
  if (required === "write" && callerId) {
    ctx.store.ensureSessionMeta(targetSession, {
      owner: callerId,
      agent: callerAgent,
      workspace: process.cwd(),
    });
  }
}

function requireAdmin(targetSession: string) {
  const meta = ctx.store.getSessionMeta(targetSession);
  if (meta?.owner && callerId && callerId !== meta.owner) {
    fail(
      `Only the owning session ("${meta.owner}") or local user can manage permissions for "${targetSession}".`,
      `Run from the owning session or without a conflicting --caller.`,
    );
  }
}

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
  scratchpad session ls [--search Q] [--owner ID] [--agent NAME] [--workspace SUBSTR] [--tag TAG] [--mode read-only|private|open] [--json] [-q]
  scratchpad session show [SESSION] [-s SESSION] [--json]
  scratchpad session meta [SESSION] [--mode MODE] [--owner ID] [--agent NAME] [--workspace DIR] [--tag TAG]... [--json]
  scratchpad session mode <read-only|private|open> [-s SESSION] [--json]
  scratchpad session grant [SESSION] --to <CALLER> [--access read|write] [--json]
  scratchpad session revoke [SESSION] --to <CALLER> [--json]
  scratchpad session request [SESSION] [--access read|write] [--reason TEXT] [--json]
  scratchpad session requests [-s SESSION] [--status pending|approved|denied|all] [--json] [-q]
  scratchpad session approve <REQ_ID> [-s SESSION] [--json]
  scratchpad session deny <REQ_ID> [-s SESSION] [--json]
  scratchpad session clear [SESSION] [-s SESSION]
  scratchpad session rm <SESSION>`);
        break;
      }
      if (sub === "ls") {
        const modeFilter = strFlag(parsed, "mode");
        const list = ctx.store.listSessions({
          caller: callerId,
          owner: strFlag(parsed, "owner"),
          agent: strFlag(parsed, "agent"),
          workspace: strFlag(parsed, "workspace"),
          tag: strFlag(parsed, "tag"),
          accessMode: modeFilter ? SessionAccessModeSchema.parse(modeFilter) : undefined,
          search: strFlag(parsed, "search"),
        });
        if (asJson) printJson(list);
        else if (quiet) {
          for (const s of list) console.log(s.id);
        } else if (list.length === 0) {
          console.log("No scratchpad sessions.");
        } else {
          for (const s of list) {
            const ownerStr = s.owner ? `owner:${s.owner}` : "unowned";
            const reqStr =
              s.pendingRequestCount > 0 ? `\t${s.pendingRequestCount} pending` : "";
            console.log(
              `${s.id}\t${s.accessMode}\t${ownerStr}\t${s.title}\t${s.blockCount} blocks\t${s.taskCount} tasks\t${s.openNoteCount} notes\trev ${s.revision}${reqStr}`,
            );
          }
        }
        break;
      }
      if (sub === "show") {
        const target = args[0] ?? sessionId;
        requireAccess(target, "read");
        const doc = ctx.store.get(target);
        if (asJson) printJson(doc);
        else if (!doc) console.log(`No scratchpad for session "${target}".`);
        else console.log(summarizeDocumentForAgent(doc));
        break;
      }
      if (sub === "meta") {
        const target = args[0] ?? sessionId;
        const modeVal = strFlag(parsed, "mode");
        const ownerVal = strFlag(parsed, "owner");
        const agentVal = strFlag(parsed, "agent");
        const wsVal = strFlag(parsed, "workspace");
        const tagsVal = parsed.multiFlags.get("tag");
        const hasPatch =
          modeVal !== undefined ||
          ownerVal !== undefined ||
          agentVal !== undefined ||
          wsVal !== undefined ||
          (tagsVal !== undefined && tagsVal.length > 0);
        if (hasPatch) {
          requireAdmin(target);
          const updated = ctx.store.updateSessionMeta(target, {
            ...(modeVal !== undefined
              ? { accessMode: SessionAccessModeSchema.parse(modeVal) }
              : {}),
            ...(ownerVal !== undefined ? { owner: ownerVal || null } : {}),
            ...(agentVal !== undefined ? { agent: agentVal || null } : {}),
            ...(wsVal !== undefined ? { workspace: wsVal || null } : {}),
            ...(tagsVal !== undefined ? { tags: tagsVal } : {}),
          });
          printJson(updated);
        } else {
          const meta = ctx.store.getSessionMeta(target);
          if (!meta) fail(`No metadata found for session "${target}".`);
          printJson(meta);
        }
        break;
      }
      if (sub === "mode") {
        const rawMode = args[0];
        if (!rawMode) {
          fail(
            "Missing <read-only|private|open>.",
            "Usage: scratchpad session mode <read-only|private|open> [-s SESSION]",
          );
        }
        const target = args[1] ?? sessionId;
        requireAdmin(target);
        const mode = SessionAccessModeSchema.parse(rawMode);
        const updated = ctx.store.updateSessionMeta(target, { accessMode: mode });
        if (asJson) printJson(updated);
        else console.log(`Set access mode for "${target}" to "${updated.accessMode}".`);
        break;
      }
      if (sub === "grant") {
        const target = args[0] ?? sessionId;
        const grantee = strFlag(parsed, "to");
        if (!grantee) {
          fail(
            "Missing --to <CALLER>.",
            `Usage: scratchpad session grant ${target} --to <CALLER> [--access read|write]`,
          );
        }
        requireAdmin(target);
        const access = SessionGrantAccessSchema.parse(strFlag(parsed, "access") ?? "read");
        const grant = ctx.store.grantAccess(target, grantee, access, callerId ?? "user");
        if (asJson) printJson(grant);
        else console.log(`Granted ${grant.access} access on "${target}" to "${grant.grantee}".`);
        break;
      }
      if (sub === "revoke") {
        const target = args[0] ?? sessionId;
        const grantee = strFlag(parsed, "to");
        if (!grantee) {
          fail(
            "Missing --to <CALLER>.",
            `Usage: scratchpad session revoke ${target} --to <CALLER>`,
          );
        }
        requireAdmin(target);
        const revoked = ctx.store.revokeAccess(target, grantee);
        if (asJson) printJson({ ok: true, revoked, sessionId: target, grantee });
        else console.log(revoked ? `Revoked "${grantee}" on "${target}".` : `No grant for "${grantee}".`);
        break;
      }
      if (sub === "request") {
        const target = args[0] ?? sessionId;
        const requester = strFlag(parsed, "as") ?? callerId;
        if (!requester) {
          fail(
            "Missing caller identity for access request.",
            "Pass --caller <ID> (or set $SCRATCHPAD_CALLER).",
          );
        }
        const access = SessionGrantAccessSchema.parse(strFlag(parsed, "access") ?? "read");
        const req = ctx.store.requestAccess(target, requester, access, strFlag(parsed, "reason"));
        if (asJson) printJson(req);
        else if (quiet) console.log(req.id);
        else console.log(`Requested ${req.access} access to "${target}" (${req.id}).`);
        break;
      }
      if (sub === "requests") {
        const target = args[0] ?? sessionId;
        const rawStatus = strFlag(parsed, "status") ?? "pending";
        const status =
          rawStatus === "all"
            ? "all"
            : SessionAccessRequestStatusSchema.parse(rawStatus);
        const list = ctx.store.listAccessRequests(target, status);
        if (asJson) printJson(list);
        else if (quiet) {
          for (const r of list) console.log(r.id);
        } else if (list.length === 0) {
          console.log(`No ${rawStatus} access requests for "${target}".`);
        } else {
          for (const r of list) {
            console.log(
              `${r.id}\t${r.status}\t${r.access}\t${r.requester}${r.reason ? `\t${r.reason}` : ""}`,
            );
          }
        }
        break;
      }
      if (sub === "approve" || sub === "deny") {
        const reqId = args[0];
        if (!reqId) {
          fail(`Missing <REQ_ID>.`, `Usage: scratchpad session ${sub} <REQ_ID> [-s SESSION]`);
        }
        requireAdmin(sessionId);
        const decision = sub === "approve" ? "approved" : "denied";
        const res = ctx.store.resolveAccessRequest(
          sessionId,
          reqId,
          decision,
          callerId ?? "user",
        );
        if (asJson) printJson(res);
        else console.log(`${decision === "approved" ? "Approved" : "Denied"} ${res.request.id} for "${res.request.requester}" (${res.request.access}).`);
        break;
      }
      if (sub === "clear" || sub === "rm") {
        const target = args[0] ?? sessionId;
        requireAccess(target, "write");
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
      requireAccess(sessionId, "write");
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
      else {
        console.log(`Updated "${doc.title}" (rev ${doc.revision}, ${doc.blocks.length} blocks, ${doc.tasks.length} tasks).`);
        const notice = formatPendingUserUpdatesNotice(doc);
        if (notice) console.log(`\n${notice}`);
      }
      break;
    }

    case "block": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad block ls [-s SESSION] [--json] [-q]
  scratchpad block get <BLOCK_ID> [-s SESSION] [--json]
  scratchpad block set <BLOCK_ID> [-s SESSION] (--data '<json>' | --file <path|->)
  scratchpad block check <BLOCK_ID> <ITEM_ID> --status <todo|in_progress|done|blocked> [-s SESSION] [--json]
  scratchpad block pick <BLOCK_ID> <QUESTION_ID> [--option ID]... [--other TEXT] [--clear] [-s SESSION] [--json]
  scratchpad block reorder <BLOCK_ID>... [--page ID] [-s SESSION] [--json]
  scratchpad block rm <BLOCK_ID> [-s SESSION]`);
        break;
      }
      requireAccess(sessionId, sub === "ls" || sub === "get" ? "read" : "write");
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
        const block = doc ? findBlockById(doc.blocks, blockId) : undefined;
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
      if (sub === "check") {
        const blockId = args[0];
        const itemId = args[1];
        const statusRaw = strFlag(parsed, "status") ?? args[2];
        if (!blockId || !itemId || !statusRaw) {
          fail(
            "Missing <BLOCK_ID>, <ITEM_ID>, or --status.",
            "Usage: scratchpad block check <BLOCK_ID> <ITEM_ID> --status <todo|in_progress|done|blocked>",
          );
        }
        const parsedStatus = ChecklistStatusSchema.safeParse(statusRaw);
        if (!parsedStatus.success) {
          fail(
            `Invalid status "${statusRaw}".`,
            "Expected one of: todo, in_progress, done, blocked.",
          );
        }
        const status = parsedStatus.data;
        const updated = ctx.store.toggleChecklistItem(
          sessionId,
          blockId,
          itemId,
          status,
          true,
        );
        const updatedBlock = updated.blocks.find((b) => b.id === blockId);
        const updatedItem =
          updatedBlock?.type === "checklist" && updatedBlock.source === "tasks"
            ? updated.tasks.find((t) => t.id === itemId)
            : updatedBlock?.type === "checklist"
              ? updatedBlock.items.find((i) => i.id === itemId)
              : undefined;
        if (asJson) printJson(updatedItem ?? { blockId, itemId, status });
        else {
          console.log(
            `Updated "${blockId}/${itemId}" → ${status} (rev ${updated.revision}).`,
          );
        }
        break;
      }
      if (sub === "pick") {
        const blockId = args[0];
        const questionId = args[1];
        if (!blockId || !questionId) {
          fail(
            "Missing <BLOCK_ID> or <QUESTION_ID>.",
            "Usage: scratchpad block pick <BLOCK_ID> <QUESTION_ID> [--option ID]... [--other TEXT] [--clear]",
          );
        }
        const clear = boolFlag(parsed, "clear");
        const rawOptions = (parsed.multiFlags.get("option") ?? [])
          .flatMap((v) => v.split(","))
          .map((v) => v.trim())
          .filter(Boolean);
        const other = strFlag(parsed, "other");
        if (!clear && rawOptions.length === 0 && other === undefined) {
          fail(
            "Provide at least one of --option <ID>, --other <TEXT>, or --clear.",
            "Usage: scratchpad block pick <BLOCK_ID> <QUESTION_ID> --option <ID>",
          );
        }
        const updated = ctx.store.updateChoice(sessionId, blockId, questionId, {
          ...(clear
            ? { selectedIds: [], otherText: null }
            : {
                ...(rawOptions.length > 0 ? { selectedIds: rawOptions } : {}),
                ...(other !== undefined ? { otherText: other } : {}),
              }),
        });
        const updatedBlock = updated.blocks.find((b) => b.id === blockId);
        const updatedQuestion =
          updatedBlock?.type === "choices"
            ? updatedBlock.questions.find((q) => q.id === questionId)
            : undefined;
        if (asJson) printJson(updatedQuestion ?? updatedBlock);
        else {
          const picked = [
            ...(updatedQuestion?.selectedIds ?? []),
            ...(updatedQuestion?.otherText
              ? [`other:${updatedQuestion.otherText}`]
              : []),
          ];
          console.log(
            picked.length > 0
              ? `Updated "${blockId}/${questionId}" → ${picked.join(", ")} (rev ${updated.revision}).`
              : `Cleared "${blockId}/${questionId}" (rev ${updated.revision}).`,
          );
        }
        break;
      }
      if (sub === "reorder") {
        if (args.length === 0) {
          fail(
            "Provide at least one <BLOCK_ID>.",
            "Usage: scratchpad block reorder <BLOCK_ID>... [--page ID] [-s SESSION]",
          );
        }
        const pageId = strFlag(parsed, "page");
        const updated = ctx.store.reorderBlocks(sessionId, args, pageId, true);
        if (asJson) printJson(updated.blocks.map((b) => b.id));
        else console.log(`Reordered blocks (rev ${updated.revision}).`);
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

    case "slide": {
      if (wantHelp || !sub) {
        console.log(`Usage:
  scratchpad slide ls <BLOCK_ID> [-s SESSION] [--json] [-q]
  scratchpad slide get <BLOCK_ID> <SLIDE_ID> [-s SESSION] [--json]
  scratchpad slide add <BLOCK_ID> [-s SESSION] (--data '<json>' | --file <path|->) [--after SLIDE_ID] [--position start|end] [--json]
  scratchpad slide update <BLOCK_ID> <SLIDE_ID> [-s SESSION] [--title T] [--subtitle S] [--note N] [--data '<json>' | --file <path|->] [--json]
  scratchpad slide reorder <BLOCK_ID> <SLIDE_ID>... [-s SESSION] [--json]
  scratchpad slide rm <BLOCK_ID> <SLIDE_ID> [-s SESSION]`);
        break;
      }
      requireAccess(sessionId, sub === "ls" || sub === "get" ? "read" : "write");
      const blockId = args[0];
      if (!blockId) {
        fail("Missing <BLOCK_ID>.", `Usage: scratchpad slide ${sub} <BLOCK_ID> ...`);
      }
      if (sub === "ls") {
        const doc = ctx.store.get(sessionId);
        const block = doc?.blocks.find((b) => b.id === blockId);
        if (!block || block.type !== "slideshow") {
          fail(`Slideshow block "${blockId}" not found.`);
        }
        if (asJson) printJson(block.slides);
        else if (quiet) {
          for (const s of block.slides) console.log(s.id);
        } else {
          block.slides.forEach((s, idx) => {
            console.log(`${idx + 1}\t${s.id}\t${s.title}\t(${s.blocks.length} blocks)`);
          });
        }
        break;
      }
      if (sub === "get") {
        const slideId = args[1];
        if (!slideId) {
          fail("Missing <SLIDE_ID>.", "Usage: scratchpad slide get <BLOCK_ID> <SLIDE_ID>");
        }
        const doc = ctx.store.get(sessionId);
        const block = doc?.blocks.find((b) => b.id === blockId);
        if (!block || block.type !== "slideshow") {
          fail(`Slideshow block "${blockId}" not found.`);
        }
        const slide = block.slides.find((s) => s.id === slideId);
        if (!slide) fail(`Slide "${slideId}" not found in "${blockId}".`);
        printJson(slide);
        break;
      }
      if (sub === "add") {
        const raw = JSON.parse(readInputText(parsed, "data"));
        const slide = SlideshowSlideSchema.parse(raw);
        const updated = ctx.store.addSlide(sessionId, blockId, slide, {
          afterSlideId: strFlag(parsed, "after"),
          position: strFlag(parsed, "position") as "start" | "end" | undefined,
        });
        if (asJson) printJson(slide);
        else if (quiet) console.log(slide.id);
        else {
          console.log(
            `Added slide "${slide.id}" to "${blockId}" (rev ${updated.revision}).`,
          );
        }
        break;
      }
      if (sub === "update") {
        const slideId = args[1];
        if (!slideId) {
          fail("Missing <SLIDE_ID>.", "Usage: scratchpad slide update <BLOCK_ID> <SLIDE_ID> ...");
        }
        let patch: {
          title?: string;
          subtitle?: string | null;
          note?: string | null;
          blocks?: z.infer<typeof SlideChildBlockSchema>[];
        } = {};
        if (
          strFlag(parsed, "data") !== undefined ||
          strFlag(parsed, "file") !== undefined ||
          boolFlag(parsed, "stdin")
        ) {
          const raw = JSON.parse(readInputText(parsed, "data")) as Record<string, unknown>;
          patch = z
            .object({
              title: z.string().min(1).max(200).optional(),
              subtitle: z.string().max(400).nullable().optional(),
              note: z.string().max(8000).nullable().optional(),
              blocks: z.array(SlideChildBlockSchema).max(20).optional(),
            })
            .parse(raw);
        }
        const title = strFlag(parsed, "title");
        const subtitle = strFlag(parsed, "subtitle");
        const note = strFlag(parsed, "note");
        if (title !== undefined) patch.title = title;
        if (subtitle !== undefined) patch.subtitle = subtitle || null;
        if (note !== undefined) patch.note = note || null;
        if (Object.keys(patch).length === 0) {
          fail(
            "No slide fields provided to update.",
            "Pass --title, --subtitle, --note, --data '<json>', or --file <path|->.",
          );
        }
        const updated = ctx.store.updateSlide(sessionId, blockId, slideId, patch);
        const updatedBlock = updated.blocks.find((b) => b.id === blockId);
        const slide =
          updatedBlock?.type === "slideshow"
            ? updatedBlock.slides.find((s) => s.id === slideId)
            : undefined;
        if (asJson) printJson(slide ?? updated);
        else if (quiet) console.log(slideId);
        else {
          console.log(
            `Updated slide "${slideId}" in "${blockId}" (rev ${updated.revision}).`,
          );
        }
        break;
      }
      if (sub === "reorder") {
        const slideIds = args.slice(1);
        if (slideIds.length === 0) {
          fail("Missing <SLIDE_ID>...", "Usage: scratchpad slide reorder <BLOCK_ID> <SLIDE_ID>...");
        }
        const updated = ctx.store.reorderSlides(sessionId, blockId, slideIds);
        if (asJson) printJson(updated);
        else console.log(`Reordered slides in "${blockId}" (rev ${updated.revision}).`);
        break;
      }
      if (sub === "rm" || sub === "remove") {
        const slideId = args[1];
        if (!slideId) {
          fail("Missing <SLIDE_ID>.", "Usage: scratchpad slide rm <BLOCK_ID> <SLIDE_ID>");
        }
        const updated = ctx.store.removeSlide(sessionId, blockId, slideId);
        if (asJson) printJson(updated);
        else console.log(`Removed slide "${slideId}" from "${blockId}" (rev ${updated.revision}).`);
        break;
      }
      fail(
        `Unknown slide subcommand "${sub}".`,
        "Run `scratchpad slide --help` for available subcommands.",
      );
      break;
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
      requireAccess(sessionId, sub === "ls" || sub === "get" ? "read" : "write");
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
  scratchpad note add <BODY> [-s SESSION] [--block __canvas__] [--quote TEXT] [--rect X,Y,W,H] [--excerpt TEXT] [--page ID] [--author agent|user] [--json] [-q]
  scratchpad note edit <NOTE_ID> <BODY> [-s SESSION] [--reply <REPLY_ID>] [--json]
  scratchpad note reply <NOTE_ID> <BODY> [-s SESSION] [--resolve] [--author agent|user] [--json]
  scratchpad note resolve <NOTE_ID> [-s SESSION] [--reply TEXT]
  scratchpad note reopen <NOTE_ID> [-s SESSION]
  scratchpad note rm <NOTE_ID> [-s SESSION]`);
        break;
      }
      requireAccess(sessionId, sub === "ls" || sub === "get" ? "read" : "write");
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
        const rectStr = strFlag(parsed, "rect");
        const excerpt = strFlag(parsed, "excerpt");
        const pageId = strFlag(parsed, "page");
        if (rectStr && quote) {
          fail("Cannot combine --rect and --quote.", "Use either --rect or --quote.");
        }
        if (!rectStr && (excerpt || pageId)) {
          fail("--excerpt and --page require --rect.");
        }
        let anchor: AnnotationAnchor | undefined;
        if (rectStr) {
          const parts = rectStr.split(",").map((s) => Number(s.trim()));
          if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
            fail(
              `Invalid --rect "${rectStr}".`,
              "Pass 4 comma-separated percentages (0–100): --rect x,y,width,height",
            );
          }
          const checked = AnnotationAnchorSchema.safeParse({
            kind: "rect",
            x: parts[0],
            y: parts[1],
            width: parts[2],
            height: parts[3],
            ...(excerpt ? { excerpt } : {}),
            ...(pageId ? { pageId } : {}),
          });
          if (!checked.success) {
            fail(
              `Invalid --rect anchor: ${checked.error.issues.map((i) => i.message).join("; ")}`,
              "Use percentages within 0–100 where width > 0, height > 0, x + width <= 100, y + height <= 100.",
            );
          }
          anchor = checked.data;
        } else if (quote) {
          const checked = AnnotationAnchorSchema.safeParse({
            kind: "quote",
            quote,
          });
          if (!checked.success) {
            fail(
              `Invalid --quote anchor: ${checked.error.issues.map((i) => i.message).join("; ")}`,
            );
          }
          anchor = checked.data;
        }
        const author = (strFlag(parsed, "author") ?? "agent") as "user" | "agent";
        const updated = ctx.store.addAnnotation(sessionId, {
          blockId: strFlag(parsed, "block") ?? "__canvas__",
          body,
          anchor,
          author,
        });
        const added = updated.annotations[updated.annotations.length - 1];
        if (asJson) printJson(added);
        else if (quiet) console.log(added.id);
        else console.log(`Added note ${added.id}.`);
        break;
      }
      if (sub === "edit") {
        const noteId = args[0];
        const body = args.slice(1).join(" ").trim() || strFlag(parsed, "body");
        const replyId = strFlag(parsed, "reply");
        if (!noteId || !body) {
          fail(
            "Usage: scratchpad note edit <NOTE_ID> <BODY> [--reply <REPLY_ID>]",
          );
        }
        const updated = replyId
          ? ctx.store.updateAnnotationReply(sessionId, noteId, replyId, { body })
          : ctx.store.updateAnnotation(sessionId, noteId, { body });
        const note = updated.annotations.find((a) => a.id === noteId);
        if (asJson) printJson(note);
        else if (quiet) console.log(replyId ?? noteId);
        else if (replyId) console.log(`Updated reply ${replyId} on ${noteId}.`);
        else console.log(`Updated note ${noteId}.`);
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
      requireAccess(sessionId, sub === "get" ? "read" : "write");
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
      requireAccess(sessionId, sub === "ls" ? "read" : "write");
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
      requireAccess(sessionId, sub === "ls" ? "read" : "write");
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
      requireAccess(sessionId, "read");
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
