import { spawn } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import Database from "better-sqlite3";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import {
  AcceptanceStatusSchema,
  AnnotationAnchorSchema,
  ChecklistStatusSchema,
  ChoiceUpdatePatchSchema,
  IMAGE_MIME,
  InputValueSchema,
  MIGRATIONS,
  ScratchpadBlockSchema,
  ScratchpadPageSchema,
  ScratchpadPrefsPatchSchema,
  ScratchpadPrefsStore,
  ScratchpadStore,
  ScratchpadTaskSchema,
  SessionAccessModeSchema,
  SessionAccessRequestStatusSchema,
  SessionGrantAccessSchema,
  SessionMetadataPatchSchema,
  SlideChildBlockSchema,
  SlideshowSlideSchema,
  TableCellSchema,
  TaskPrioritySchema,
  ToneSchema,
  buildPortableSnapshot,
  findBlockById,
  readNoteImageFile,
  renderExportHtml,
  saveNoteImageDataUrl,
  slugifyFilename,
  type ScratchpadUpdateSignal,
  type SessionAccessMode,
} from "@arthurnw/scratchpad-core";
import { z } from "zod";

export interface StandaloneContext {
  db: Database.Database;
  store: ScratchpadStore;
  prefs: ScratchpadPrefsStore;
  dataDir: string;
  workspaceRoot: string;
  publish: (signal: ScratchpadUpdateSignal) => void;
  subscribe: (fn: (signal: ScratchpadUpdateSignal) => void) => () => void;
}

export function defaultDataDir(): string {
  const xdg = process.env.XDG_DATA_HOME?.trim();
  const base = xdg || path.join(os.homedir(), ".local", "share");
  return path.join(base, "scratchpad");
}

export function createStandaloneContext(opts?: {
  dataDir?: string;
  workspaceRoot?: string;
  defaultAccessMode?: SessionAccessMode;
}): StandaloneContext {
  const dataDir = opts?.dataDir ?? defaultDataDir();
  const workspaceRoot = opts?.workspaceRoot ?? process.cwd();
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const db = new Database(path.join(dataDir, "scratchpad.db"));
  db.pragma("busy_timeout = 5000");
  db.pragma("journal_mode = WAL");
  for (const sql of MIGRATIONS) {
    db.exec(sql);
  }

  const store = new ScratchpadStore(db, {
    defaultAccessMode: opts?.defaultAccessMode,
  });
  const prefs = new ScratchpadPrefsStore();
  const listeners = new Set<(signal: ScratchpadUpdateSignal) => void>();

  return {
    db,
    store,
    prefs,
    dataDir,
    workspaceRoot,
    publish(signal) {
      for (const fn of listeners) {
        try {
          fn(signal);
        } catch {
          // ignore broken stream listeners
        }
      }
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

const MAX_HTTP_BODY_BYTES = 10 * 1024 * 1024;
const MAX_SNIPPET_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

const LOOPBACK_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const LOOPBACK_ORIGIN_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

function safeWithin(target: string, root: string): boolean {
  const normRoot = path.resolve(root);
  const normTarget = path.resolve(target);
  return normTarget === normRoot || normTarget.startsWith(normRoot + path.sep);
}

function resolveConfinedFile(rawPath: string, workspaceRoot: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new Error("Invalid file path");
  }
  const abs = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(workspaceRoot, trimmed);
  const real = fs.existsSync(abs) ? fs.realpathSync(abs) : abs;
  const realWs = fs.existsSync(workspaceRoot)
    ? fs.realpathSync(workspaceRoot)
    : workspaceRoot;
  const realTmp = fs.existsSync("/tmp") ? fs.realpathSync("/tmp") : "/tmp";
  if (!safeWithin(real, realWs) && !safeWithin(real, realTmp)) {
    throw new Error("Path is outside workspace and /tmp");
  }
  return real;
}

function readConfinedFile(
  rawPath: string,
  workspaceRoot: string,
  maxBytes: number,
): { full: string; bytes: Buffer } {
  const full = resolveConfinedFile(rawPath, workspaceRoot);
  const stat = fs.statSync(full);
  if (!stat.isFile()) {
    throw new Error("Not a regular file");
  }
  if (stat.size > maxBytes) {
    throw new Error("File exceeds maximum allowed size");
  }
  return { full, bytes: fs.readFileSync(full) };
}

export interface CreateHttpAppOptions {
  onShutdown?: () => void;
}

export function createHttpApp(
  ctx: StandaloneContext,
  opts?: CreateHttpAppOptions,
): Hono {
  const app = new Hono();

  // Security headers, DNS-rebinding protection, and cross-site CSRF protection
  app.use("*", async (c, next) => {
    const host = c.req.header("host");
    if (host && !LOOPBACK_HOST_RE.test(host.trim())) {
      return c.text("Forbidden host", 403);
    }

    const origin = c.req.header("origin");
    if (origin && !LOOPBACK_ORIGIN_RE.test(origin.trim())) {
      return c.text("Forbidden origin", 403);
    }

    const fetchSite = c.req.header("sec-fetch-site")?.toLowerCase();
    if (fetchSite === "cross-site") {
      return c.text("Cross-site requests are not allowed", 403);
    }

    await next();

    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "SAMEORIGIN");
    c.header("Referrer-Policy", "no-referrer");
  });

  app.use(
    "/api/*",
    bodyLimit({
      maxSize: MAX_HTTP_BODY_BYTES,
      onError: (c) => c.text("Request body too large", 413),
    }),
  );

  app.onError((err, c) => {
    if (err instanceof z.ZodError) {
      return c.json({ error: "Invalid request payload", issues: err.issues }, 400);
    }
    if (err instanceof SyntaxError) {
      return c.json({ error: "Malformed JSON payload" }, 400);
    }
    return c.json({ error: "Internal server error" }, 500);
  });

  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      service: "scratchpad",
      pid: process.pid,
      dataDir: ctx.dataDir,
    }),
  );

  app.post("/api/internal/notify", async (c) => {
    const body = z
      .object({
        threadId: z.string().min(1),
        revision: z.number().int().nonnegative(),
        source: z.enum(["agent", "user"]),
        autoOpen: z.boolean().optional(),
      })
      .parse(await c.req.json());
    ctx.publish(body);
    return c.json({ ok: true });
  });

  app.post("/api/internal/shutdown", (c) => {
    if (!opts?.onShutdown) {
      return c.json({ error: "Shutdown not supported in this mode" }, 405);
    }
    setTimeout(() => opts.onShutdown?.(), 20);
    return c.json({ ok: true });
  });

  function emit(
    threadId: string,
    revision: number,
    source: "agent" | "user",
    autoOpen = false,
  ) {
    ctx.publish({ threadId, revision, source, autoOpen });
  }

  function callerFromReq(c: { req: { header: (name: string) => string | undefined } }) {
    const role = c.req.header("x-scratchpad-role")?.trim().toLowerCase();
    const isHuman = role === "user";
    const caller = c.req.header("x-scratchpad-caller")?.trim() || null;
    const agent = c.req.header("x-scratchpad-agent")?.trim() || null;
    const workspace = c.req.header("x-scratchpad-workspace")?.trim() || null;
    return { isHuman, caller, agent, workspace };
  }

  function isSessionAdmin(
    sessionId: string,
    reqCaller: { isHuman: boolean; caller: string | null },
  ): boolean {
    if (reqCaller.isHuman) return true;
    const meta = ctx.store.getSessionMeta(sessionId);
    if (!meta || !meta.owner) return true;
    return reqCaller.caller === meta.owner;
  }

  // Enforce session access permissions on all /api/doc/:id routes
  app.use("/api/doc/:id", async (c, next) => {
    const id = c.req.param("id");
    const reqCaller = callerFromReq(c);
    const required = c.req.method === "GET" || c.req.method === "HEAD" ? "read" : "write";
    const check = ctx.store.checkAccess(id, reqCaller.caller, required, {
      isHuman: reqCaller.isHuman,
    });
    if (!check.allowed) {
      return c.json(
        {
          error: check.reason ?? "Access denied",
          code: "ACCESS_DENIED",
          sessionId: id,
          requiredAccess: required,
          accessMode: check.accessMode,
          owner: check.owner,
          hint: `Request access via POST /api/sessions/${encodeURIComponent(id)}/access-requests or \`scratchpad session request ${id} --access ${required}\`, or have the owner grant it with \`scratchpad session grant ${id} --to ${reqCaller.caller ?? "<caller>"} --access ${required}\`.`,
        },
        403,
      );
    }
    if (required === "write" && reqCaller.caller) {
      ctx.store.ensureSessionMeta(id, {
        owner: reqCaller.caller,
        agent: reqCaller.agent,
        workspace: reqCaller.workspace,
      });
    }
    await next();
  });

  app.use("/api/doc/:id/*", async (c, next) => {
    const id = c.req.param("id");
    const reqCaller = callerFromReq(c);
    const required = c.req.method === "GET" || c.req.method === "HEAD" ? "read" : "write";
    const check = ctx.store.checkAccess(id, reqCaller.caller, required, {
      isHuman: reqCaller.isHuman,
    });
    if (!check.allowed) {
      return c.json(
        {
          error: check.reason ?? "Access denied",
          code: "ACCESS_DENIED",
          sessionId: id,
          requiredAccess: required,
          accessMode: check.accessMode,
          owner: check.owner,
          hint: `Request access via POST /api/sessions/${encodeURIComponent(id)}/access-requests or \`scratchpad session request ${id} --access ${required}\`, or have the owner grant it with \`scratchpad session grant ${id} --to ${reqCaller.caller ?? "<caller>"} --access ${required}\`.`,
        },
        403,
      );
    }
    if (required === "write" && reqCaller.caller) {
      ctx.store.ensureSessionMeta(id, {
        owner: reqCaller.caller,
        agent: reqCaller.agent,
        workspace: reqCaller.workspace,
      });
    }
    await next();
  });

  // Preferences (~/.config/scratchpad/prefs.json)
  app.get("/api/prefs", (c) => c.json(ctx.prefs.get()));
  app.patch("/api/prefs", async (c) => {
    const body = ScratchpadPrefsPatchSchema.parse(await c.req.json());
    return c.json(ctx.prefs.update(body));
  });

  // Private human-only notes (intentionally not exposed to MCP/agents)
  app.get("/api/doc/:id/personal-notes", (c) => {
    return c.json(ctx.store.getPersonalNotes(c.req.param("id")));
  });
  app.put("/api/doc/:id/personal-notes", async (c) => {
    const body = z
      .object({ html: z.string().max(200_000) })
      .parse(await c.req.json());
    return c.json(ctx.store.savePersonalNotes(c.req.param("id"), body.html));
  });

  // SSE realtime stream
  app.get("/api/events", (c) => {
    const sessionId = c.req.query("sessionId");
    return streamSSE(c, async (stream) => {
      const unsub = ctx.subscribe((signal) => {
        if (sessionId && signal.threadId !== sessionId) return;
        void stream.writeSSE({
          event: "update",
          data: JSON.stringify(signal),
        });
      });
      stream.onAbort(() => unsub());
      await new Promise<void>((resolve) => {
        stream.onAbort(() => resolve());
      });
    });
  });

  // Sessions & surgical read/write endpoints
  app.get("/api/sessions", (c) => {
    const reqCaller = callerFromReq(c);
    const rawMode = c.req.query("mode") || c.req.query("accessMode") || undefined;
    const accessMode = rawMode ? SessionAccessModeSchema.parse(rawMode) : undefined;
    return c.json(
      ctx.store.listSessions({
        caller: reqCaller.caller,
        isHuman: reqCaller.isHuman,
        owner: c.req.query("owner") || undefined,
        agent: c.req.query("agent") || undefined,
        workspace: c.req.query("workspace") || undefined,
        tag: c.req.query("tag") || undefined,
        accessMode,
        search: c.req.query("search") || c.req.query("q") || undefined,
      }),
    );
  });

  app.get("/api/sessions/:id/meta", (c) => {
    const id = c.req.param("id");
    const meta = ctx.store.getSessionMeta(id);
    if (!meta) return c.text("Session not found", 404);
    return c.json(meta);
  });

  app.patch("/api/sessions/:id/meta", async (c) => {
    const id = c.req.param("id");
    const reqCaller = callerFromReq(c);
    if (!isSessionAdmin(id, reqCaller)) {
      return c.json(
        {
          error: `Only the owning session or user can modify metadata for "${id}".`,
          code: "ACCESS_DENIED",
        },
        403,
      );
    }
    const patch = SessionMetadataPatchSchema.parse(await c.req.json());
    const meta = ctx.store.updateSessionMeta(id, patch);
    const rev = ctx.store.get(id)?.revision ?? 0;
    emit(id, rev, reqCaller.isHuman ? "user" : "agent", false);
    return c.json(meta);
  });

  app.get("/api/sessions/:id/grants", (c) => {
    const id = c.req.param("id");
    const reqCaller = callerFromReq(c);
    const check = ctx.store.checkAccess(id, reqCaller.caller, "read", {
      isHuman: reqCaller.isHuman,
    });
    if (!check.allowed) {
      return c.json({ error: check.reason ?? "Access denied", code: "ACCESS_DENIED" }, 403);
    }
    return c.json(ctx.store.listGrants(id));
  });

  app.post("/api/sessions/:id/grants", async (c) => {
    const id = c.req.param("id");
    const reqCaller = callerFromReq(c);
    if (!isSessionAdmin(id, reqCaller)) {
      return c.json(
        {
          error: `Only the owning session or user can grant access to "${id}".`,
          code: "ACCESS_DENIED",
        },
        403,
      );
    }
    const body = z
      .object({
        grantee: z.string().min(1).max(200),
        access: SessionGrantAccessSchema.default("read"),
      })
      .parse(await c.req.json());
    const grant = ctx.store.grantAccess(
      id,
      body.grantee,
      body.access,
      reqCaller.isHuman ? "user" : reqCaller.caller,
    );
    const rev = ctx.store.get(id)?.revision ?? 0;
    emit(id, rev, reqCaller.isHuman ? "user" : "agent", false);
    return c.json(grant);
  });

  app.delete("/api/sessions/:id/grants/:grantee", (c) => {
    const id = c.req.param("id");
    const reqCaller = callerFromReq(c);
    if (!isSessionAdmin(id, reqCaller)) {
      return c.json(
        {
          error: `Only the owning session or user can revoke access to "${id}".`,
          code: "ACCESS_DENIED",
        },
        403,
      );
    }
    const revoked = ctx.store.revokeAccess(id, c.req.param("grantee"));
    const rev = ctx.store.get(id)?.revision ?? 0;
    emit(id, rev, reqCaller.isHuman ? "user" : "agent", false);
    return c.json({ ok: true, revoked });
  });

  app.get("/api/sessions/:id/access-requests", (c) => {
    const id = c.req.param("id");
    const reqCaller = callerFromReq(c);
    const rawStatus = c.req.query("status") || "pending";
    const status =
      rawStatus === "all"
        ? "all"
        : SessionAccessRequestStatusSchema.parse(rawStatus);
    const all = ctx.store.listAccessRequests(id, status);
    if (isSessionAdmin(id, reqCaller)) {
      return c.json(all);
    }
    return c.json(all.filter((r) => reqCaller.caller && r.requester === reqCaller.caller));
  });

  app.post("/api/sessions/:id/access-requests", async (c) => {
    const id = c.req.param("id");
    const reqCaller = callerFromReq(c);
    const body = z
      .object({
        requester: z.string().min(1).max(200).optional(),
        access: SessionGrantAccessSchema.default("read"),
        reason: z.string().max(500).optional(),
      })
      .parse(await c.req.json());
    const requester = body.requester ?? reqCaller.caller;
    if (!requester) {
      return c.json(
        {
          error: "requester is required (pass requester in body or X-Scratchpad-Caller header).",
        },
        400,
      );
    }
    const request = ctx.store.requestAccess(id, requester, body.access, body.reason);
    const rev = ctx.store.get(id)?.revision ?? 0;
    emit(id, rev, "agent", false);
    return c.json(request);
  });

  app.post("/api/sessions/:id/access-requests/:reqId/approve", (c) => {
    const id = c.req.param("id");
    const reqId = c.req.param("reqId");
    const reqCaller = callerFromReq(c);
    if (!isSessionAdmin(id, reqCaller)) {
      return c.json(
        {
          error: `Only the owning session or user can approve requests for "${id}".`,
          code: "ACCESS_DENIED",
        },
        403,
      );
    }
    const result = ctx.store.resolveAccessRequest(
      id,
      reqId,
      "approved",
      reqCaller.isHuman ? "user" : reqCaller.caller,
    );
    const rev = ctx.store.get(id)?.revision ?? 0;
    emit(id, rev, reqCaller.isHuman ? "user" : "agent", false);
    return c.json(result);
  });

  app.post("/api/sessions/:id/access-requests/:reqId/deny", (c) => {
    const id = c.req.param("id");
    const reqId = c.req.param("reqId");
    const reqCaller = callerFromReq(c);
    if (!isSessionAdmin(id, reqCaller)) {
      return c.json(
        {
          error: `Only the owning session or user can deny requests for "${id}".`,
          code: "ACCESS_DENIED",
        },
        403,
      );
    }
    const result = ctx.store.resolveAccessRequest(
      id,
      reqId,
      "denied",
      reqCaller.isHuman ? "user" : reqCaller.caller,
    );
    const rev = ctx.store.get(id)?.revision ?? 0;
    emit(id, rev, reqCaller.isHuman ? "user" : "agent", false);
    return c.json(result);
  });

  // Document CRUD & mutations
  app.get("/api/doc/:id", (c) => {
    return c.json(ctx.store.get(c.req.param("id")));
  });

  app.get("/api/doc/:id/blocks", (c) => {
    const doc = ctx.store.get(c.req.param("id"));
    return c.json(doc?.blocks ?? []);
  });

  app.get("/api/doc/:id/blocks/:blockId", (c) => {
    const doc = ctx.store.get(c.req.param("id"));
    const block = doc ? findBlockById(doc.blocks, c.req.param("blockId")) : undefined;
    if (!block) return c.text("Block not found", 404);
    return c.json(block);
  });

  app.put("/api/doc/:id/blocks/:blockId", async (c) => {
    const id = c.req.param("id");
    const blockId = c.req.param("blockId");
    const raw = await c.req.json();
    const block = ScratchpadBlockSchema.parse({ ...raw, id: blockId });
    const pageId = c.req.query("pageId") || undefined;
    const pageTitle = c.req.query("pageTitle") || undefined;
    const afterBlockId = c.req.query("afterBlockId") || undefined;
    const positionParam = c.req.query("position");
    const position =
      positionParam === "start" || positionParam === "end"
        ? positionParam
        : undefined;
    const source = c.req.query("source") === "user" ? "user" : "agent";
    const doc = ctx.store.upsertBlock(
      id,
      { block, pageId, pageTitle, afterBlockId, position },
      source === "agent",
    );
    emit(id, doc.revision, source, false);
    return c.json(doc);
  });

  app.post("/api/doc/:id/blocks/reorder", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockIds: z.array(z.string().min(1)).max(100),
        pageId: z.string().min(1).max(120).optional(),
      })
      .parse(await c.req.json());
    const source = c.req.query("source") === "agent" ? "agent" : "user";
    const doc = ctx.store.reorderBlocks(
      id,
      body.blockIds,
      body.pageId,
      source === "agent",
    );
    emit(id, doc.revision, source, false);
    return c.json(doc);
  });

  app.delete("/api/doc/:id/blocks/:blockId", (c) => {
    const id = c.req.param("id");
    const source = c.req.query("source") === "user" ? "user" : "agent";
    const doc = ctx.store.removeBlock(
      id,
      c.req.param("blockId"),
      source === "agent",
    );
    if (!doc) return c.text("Scratchpad not found", 404);
    emit(id, doc.revision, source, false);
    return c.json(doc);
  });

  app.get("/api/doc/:id/blocks/:blockId/slides", (c) => {
    const doc = ctx.store.get(c.req.param("id"));
    const block = doc?.blocks.find((b) => b.id === c.req.param("blockId"));
    if (!block || block.type !== "slideshow") {
      return c.text("Slideshow block not found", 404);
    }
    return c.json(block.slides);
  });

  app.get("/api/doc/:id/blocks/:blockId/slides/:slideId", (c) => {
    const doc = ctx.store.get(c.req.param("id"));
    const block = doc?.blocks.find((b) => b.id === c.req.param("blockId"));
    if (!block || block.type !== "slideshow") {
      return c.text("Slideshow block not found", 404);
    }
    const slide = block.slides.find((s) => s.id === c.req.param("slideId"));
    if (!slide) return c.text("Slide not found", 404);
    return c.json(slide);
  });

  app.post("/api/doc/:id/blocks/:blockId/slides", async (c) => {
    const id = c.req.param("id");
    const blockId = c.req.param("blockId");
    const raw = (await c.req.json()) as Record<string, unknown>;
    const slide = SlideshowSlideSchema.parse(raw.slide ?? raw);
    const afterSlideId =
      (typeof raw.afterSlideId === "string" ? raw.afterSlideId : undefined) ??
      (c.req.query("afterSlideId") || undefined);
    const positionRaw =
      (typeof raw.position === "string" ? raw.position : undefined) ??
      c.req.query("position");
    const position =
      positionRaw === "start" || positionRaw === "end"
        ? positionRaw
        : undefined;
    const source = c.req.query("source") === "user" ? "user" : "agent";
    const doc = ctx.store.addSlide(
      id,
      blockId,
      slide,
      { afterSlideId, position },
      source === "agent",
    );
    emit(id, doc.revision, source, false);
    return c.json(doc);
  });

  app.post("/api/doc/:id/blocks/:blockId/slides/reorder", async (c) => {
    const id = c.req.param("id");
    const blockId = c.req.param("blockId");
    const body = z
      .object({ slideIds: z.array(z.string().min(1)).max(50) })
      .parse(await c.req.json());
    const source = c.req.query("source") === "user" ? "user" : "agent";
    const doc = ctx.store.reorderSlides(
      id,
      blockId,
      body.slideIds,
      source === "agent",
    );
    emit(id, doc.revision, source, false);
    return c.json(doc);
  });

  app.patch("/api/doc/:id/blocks/:blockId/slides/:slideId", async (c) => {
    const id = c.req.param("id");
    const blockId = c.req.param("blockId");
    const slideId = c.req.param("slideId");
    const patch = z
      .object({
        title: z.string().min(1).max(200).optional(),
        subtitle: z.string().max(400).nullable().optional(),
        note: z.string().max(8000).nullable().optional(),
        blocks: z.array(SlideChildBlockSchema).max(20).optional(),
      })
      .parse(await c.req.json());
    const source = c.req.query("source") === "user" ? "user" : "agent";
    const doc = ctx.store.updateSlide(
      id,
      blockId,
      slideId,
      patch,
      source === "agent",
    );
    emit(id, doc.revision, source, false);
    return c.json(doc);
  });

  app.delete("/api/doc/:id/blocks/:blockId/slides/:slideId", (c) => {
    const id = c.req.param("id");
    const blockId = c.req.param("blockId");
    const slideId = c.req.param("slideId");
    const source = c.req.query("source") === "user" ? "user" : "agent";
    const doc = ctx.store.removeSlide(id, blockId, slideId, source === "agent");
    emit(id, doc.revision, source, false);
    return c.json(doc);
  });

  app.get("/api/doc/:id/layout", (c) => {
    const doc = ctx.store.get(c.req.param("id"));
    return c.json({ layout: doc?.layout ?? null });
  });

  app.get("/api/doc/:id/edits", (c) => {
    const doc = ctx.store.get(c.req.param("id"));
    return c.json(doc?.pendingEdits ?? []);
  });

  app.get("/api/doc/:id/annotations", (c) => {
    const doc = ctx.store.get(c.req.param("id"));
    const status = c.req.query("status") ?? "all";
    const block = c.req.query("block");
    const author = c.req.query("author");
    const list = (doc?.annotations ?? []).filter((a) => {
      if (status === "open" && a.resolved) return false;
      if (status === "done" && !a.resolved) return false;
      if (block && a.blockId !== block) return false;
      if (author && a.author !== author) return false;
      return true;
    });
    return c.json(list);
  });

  app.get("/api/doc/:id/annotations/:noteId", (c) => {
    const doc = ctx.store.get(c.req.param("id"));
    const note = doc?.annotations.find((a) => a.id === c.req.param("noteId"));
    if (!note) return c.text("Annotation not found", 404);
    return c.json(note);
  });

  app.get("/api/doc/:id/tasks/:taskId", (c) => {
    const task = ctx.store
      .listTasks(c.req.param("id"))
      .find((t) => t.id === c.req.param("taskId"));
    if (!task) return c.text("Task not found", 404);
    return c.json(task);
  });

  app.post("/api/doc/:id/set", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        title: z.string().min(1).max(200).optional(),
        subtitle: z.string().max(400).optional(),
        layout: z.string().max(200_000).nullable().optional(),
        pages: z.array(ScratchpadPageSchema).max(20).nullable().optional(),
        tasks: z.array(ScratchpadTaskSchema).max(500).optional(),
        blocks: z.array(ScratchpadBlockSchema).max(100).default([]),
        clearAnnotations: z.boolean().optional(),
      })
      .parse(await c.req.json());
    const doc = ctx.store.setDoc(id, body);
    emit(id, doc.revision, "agent", true);
    return c.json(doc);
  });

  // First-class canonical tasks endpoints
  app.get("/api/doc/:id/tasks", (c) => {
    const id = c.req.param("id");
    const statusParam = c.req.query("status");
    const status = statusParam
      ? (statusParam.split(",").filter(Boolean) as z.infer<typeof ChecklistStatusSchema>[])
      : undefined;
    const tag = c.req.query("tag") || undefined;
    const priority = (c.req.query("priority") || undefined) as
      | z.infer<typeof TaskPrioritySchema>
      | undefined;
    const search = c.req.query("search") || undefined;
    return c.json(ctx.store.listTasks(id, { status, tag, priority, search }));
  });

  app.post("/api/doc/:id/tasks", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        id: z.string().min(1).max(120).optional(),
        title: z.string().min(1).max(400),
        detail: z.string().max(2000).optional(),
        status: ChecklistStatusSchema.optional(),
        column: z.string().max(80).optional(),
        tag: z.string().max(40).optional(),
        tone: ToneSchema.optional(),
        dueAt: z.string().max(80).optional(),
        files: z.array(z.string().max(400)).max(20).optional(),
        priority: TaskPrioritySchema.optional(),
      })
      .parse(await c.req.json());
    const { doc } = ctx.store.addTask(id, body, false);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.patch("/api/doc/:id/tasks/:taskId", async (c) => {
    const id = c.req.param("id");
    const taskId = c.req.param("taskId");
    const body = z
      .object({
        title: z.string().min(1).max(400).optional(),
        detail: z.string().max(2000).nullable().optional(),
        status: ChecklistStatusSchema.optional(),
        column: z.string().max(80).nullable().optional(),
        tag: z.string().max(40).nullable().optional(),
        tone: ToneSchema.nullable().optional(),
        dueAt: z.string().max(80).nullable().optional(),
        files: z.array(z.string().max(400)).max(20).optional(),
        priority: TaskPrioritySchema.nullable().optional(),
      })
      .parse(await c.req.json());
    const doc = ctx.store.updateTask(id, taskId, body, false);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.delete("/api/doc/:id/tasks/:taskId", (c) => {
    const id = c.req.param("id");
    const taskId = c.req.param("taskId");
    const doc = ctx.store.removeTask(id, taskId, false);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/tasks/reorder", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({ taskIds: z.array(z.string().min(1)).max(500) })
      .parse(await c.req.json());
    const doc = ctx.store.reorderTasks(id, body.taskIds, false);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/clear", (c) => {
    const id = c.req.param("id");
    ctx.store.delete(id);
    emit(id, 0, "user");
    return c.json({ ok: true as const });
  });

  app.post("/api/doc/:id/clear-edits", (c) => {
    const id = c.req.param("id");
    const doc = ctx.store.clearPendingEdits(id);
    if (doc) emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/checklist/toggle", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        itemId: z.string().min(1),
        status: ChecklistStatusSchema,
        byAgent: z.boolean().optional(),
      })
      .parse(await c.req.json());
    const byAgent = body.byAgent ?? false;
    const doc = ctx.store.toggleChecklistItem(
      id,
      body.blockId,
      body.itemId,
      body.status,
      byAgent,
    );
    emit(id, doc.revision, byAgent ? "agent" : "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/checklist/edit", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        action: z.discriminatedUnion("kind", [
          z.object({
            kind: z.literal("add"),
            title: z.string().min(1).max(400),
            detail: z.string().max(2000).optional(),
            tag: z.string().max(40).optional(),
          }),
          z.object({
            kind: z.literal("edit"),
            itemId: z.string().min(1),
            title: z.string().min(1).max(400),
            detail: z.string().max(2000).optional(),
            tag: z.string().max(40).optional(),
          }),
          z.object({ kind: z.literal("remove"), itemId: z.string().min(1) }),
          z.object({
            kind: z.literal("reorder"),
            itemIds: z.array(z.string().min(1)).max(200),
          }),
        ]),
      })
      .parse(await c.req.json());
    const doc = ctx.store.editChecklist(id, body.blockId, body.action);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/markdown", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({ blockId: z.string().min(1), content: z.string() })
      .parse(await c.req.json());
    const doc = ctx.store.updateMarkdownBlock(id, body.blockId, body.content);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/table/cell", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        rowIndex: z.number().int().min(0),
        colKey: z.string().min(1),
        value: TableCellSchema,
      })
      .parse(await c.req.json());
    const doc = ctx.store.updateTableCell(
      id,
      body.blockId,
      body.rowIndex,
      body.colKey,
      body.value,
    );
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/table/rows", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        action: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("add") }),
          z.object({
            kind: z.literal("remove"),
            rowIndex: z.number().int().min(0),
          }),
        ]),
      })
      .parse(await c.req.json());
    const doc = ctx.store.editTableRows(id, body.blockId, body.action);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/decision", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        weights: z.record(z.string(), z.number().finite()).optional(),
        selectedOptionId: z.string().nullable().optional(),
      })
      .parse(await c.req.json());
    const doc = ctx.store.updateDecision(id, body.blockId, body);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/choice", async (c) => {
    const id = c.req.param("id");
    const body = ChoiceUpdatePatchSchema.extend({
      blockId: z.string().min(1),
      questionId: z.string().min(1),
    }).parse(await c.req.json());
    const doc = ctx.store.updateChoice(id, body.blockId, body.questionId, {
      ...(body.selectedIds !== undefined
        ? { selectedIds: body.selectedIds }
        : {}),
      ...(body.otherText !== undefined ? { otherText: body.otherText } : {}),
    });
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/inputs", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        values: z.record(z.string(), InputValueSchema),
      })
      .parse(await c.req.json());
    const doc = ctx.store.updateInputs(id, body.blockId, body.values);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/board/move", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        cardId: z.string().min(1),
        targetColumnId: z.string().min(1),
        targetIndex: z.number().int().min(0).optional(),
      })
      .parse(await c.req.json());
    const doc = ctx.store.moveBoardCard(
      id,
      body.blockId,
      body.cardId,
      body.targetColumnId,
      body.targetIndex,
    );
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/acceptance", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        itemId: z.string().min(1),
        status: AcceptanceStatusSchema,
      })
      .parse(await c.req.json());
    const doc = ctx.store.updateAcceptanceStatus(
      id,
      body.blockId,
      body.itemId,
      body.status,
    );
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/variants", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        selectedId: z.string().nullable(),
      })
      .parse(await c.req.json());
    const doc = ctx.store.selectVariant(id, body.blockId, body.selectedId);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/html-state", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        state: z.record(z.string(), z.unknown()),
      })
      .parse(await c.req.json());
    const doc = ctx.store.updateHtmlState(id, body.blockId, body.state);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/layout", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        layout: z.string().max(200_000),
        summary: z.string().max(400).optional(),
        before: z.string().max(2000).optional(),
        after: z.string().max(2000).optional(),
      })
      .parse(await c.req.json());
    const doc = ctx.store.updateLayout(id, body.layout, body);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/annotations", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({
        blockId: z.string().min(1),
        body: z.string().min(1).max(4000),
        anchor: AnnotationAnchorSchema.optional(),
        images: z.array(z.string().max(300)).max(4).optional(),
      })
      .parse(await c.req.json());
    const doc = ctx.store.addAnnotation(id, { ...body, author: "user" });
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.patch("/api/doc/:id/annotations/:noteId", async (c) => {
    const id = c.req.param("id");
    const noteId = c.req.param("noteId");
    const body = z
      .object({
        body: z.string().trim().min(1).max(4000).optional(),
        images: z.array(z.string().max(300)).max(4).optional(),
      })
      .parse(await c.req.json());
    if (body.body === undefined && body.images === undefined) {
      return c.json({ error: "Provide body and/or images to update" }, 400);
    }
    try {
      const doc = ctx.store.updateAnnotation(id, noteId, body);
      emit(id, doc.revision, "user");
      return c.json(doc);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Annotation not found";
      return c.text(msg, msg.includes("not found") ? 404 : 400);
    }
  });

  app.patch("/api/doc/:id/annotations/:noteId/replies/:replyId", async (c) => {
    const id = c.req.param("id");
    const noteId = c.req.param("noteId");
    const replyId = c.req.param("replyId");
    const body = z
      .object({
        body: z.string().trim().min(1).max(4000).optional(),
        images: z.array(z.string().max(300)).max(4).optional(),
      })
      .parse(await c.req.json());
    if (body.body === undefined && body.images === undefined) {
      return c.json({ error: "Provide body and/or images to update" }, 400);
    }
    try {
      const doc = ctx.store.updateAnnotationReply(id, noteId, replyId, body);
      emit(id, doc.revision, "user");
      return c.json(doc);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Reply not found";
      return c.text(msg, msg.includes("not found") ? 404 : 400);
    }
  });

  app.post("/api/doc/:id/annotations/:noteId/resolve", async (c) => {
    const id = c.req.param("id");
    const noteId = c.req.param("noteId");
    const body = z.object({ resolved: z.boolean() }).parse(await c.req.json());
    const doc = ctx.store.resolveAnnotation(id, noteId, body.resolved);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.delete("/api/doc/:id/annotations/:noteId", (c) => {
    const id = c.req.param("id");
    const noteId = c.req.param("noteId");
    const doc = ctx.store.deleteAnnotation(id, noteId);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/annotations/:noteId/reply", async (c) => {
    const id = c.req.param("id");
    const noteId = c.req.param("noteId");
    const body = z
      .object({
        body: z.string().min(1).max(4000),
        images: z.array(z.string().max(300)).max(4).optional(),
      })
      .parse(await c.req.json());
    const doc = ctx.store.replyToAnnotation(id, noteId, {
      ...body,
      author: "user",
    });
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  app.post("/api/doc/:id/note-images", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({ dataUrl: z.string().min(1).max(8_000_000) })
      .parse(await c.req.json());
    try {
      return c.json(saveNoteImageDataUrl(ctx.dataDir, id, body.dataUrl));
    } catch (err) {
      return c.text(err instanceof Error ? err.message : "Unsupported image format", 400);
    }
  });

  app.get("/api/note-image", (c) => {
    const rel = c.req.query("path") ?? "";
    const file = readNoteImageFile(ctx.dataDir, rel);
    if (!file) return c.text("Not found", 404);
    return new Response(new Uint8Array(file.bytes), {
      headers: { "Content-Type": file.mime, "X-Content-Type-Options": "nosniff" },
    });
  });

  app.get("/api/image", (c) => {
    const rawPath = c.req.query("path");
    if (!rawPath) return c.text("Missing path", 400);
    try {
      const full = resolveConfinedFile(rawPath, ctx.workspaceRoot);
      const mime = IMAGE_MIME[path.extname(full).toLowerCase()];
      if (!mime) return c.text("Unsupported image type", 400);
      const { bytes } = readConfinedFile(rawPath, ctx.workspaceRoot, MAX_IMAGE_BYTES);
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": mime,
          "X-Content-Type-Options": "nosniff",
          ...(mime === "image/svg+xml"
            ? { "Content-Security-Policy": "default-src 'none'" }
            : {}),
        },
      });
    } catch (err) {
      return c.text(err instanceof Error ? err.message : "Not found", 404);
    }
  });

  app.get("/api/snippet", (c) => {
    const rawPath = c.req.query("path");
    const from = c.req.query("from") ? Number(c.req.query("from")) : undefined;
    const to = c.req.query("to") ? Number(c.req.query("to")) : undefined;
    if (!rawPath) return c.text("Missing path", 400);
    try {
      const { bytes } = readConfinedFile(rawPath, ctx.workspaceRoot, MAX_SNIPPET_BYTES);
      const text = bytes.toString("utf8");
      const lines = text.split(/\r?\n/);
      const startLine = Math.max(1, from ?? 1);
      const endLine = Math.min(lines.length, to ?? lines.length);
      const content =
        from !== undefined || to !== undefined
          ? lines.slice(startLine - 1, endLine).join("\n")
          : text;
      return c.json({ content, path: rawPath, startLine });
    } catch (err) {
      return c.text(err instanceof Error ? err.message : "Not found", 404);
    }
  });

  app.get("/api/doc/:id/revisions", (c) => {
    return c.json(ctx.store.listRevisions(c.req.param("id")));
  });

  async function handleExportRequest(
    id: string,
    includeAnnotations: boolean,
    renderedDiagrams?: Record<string, string>,
    scope?: { pageId?: string; blockId?: string },
  ): Promise<Response> {
    const doc = ctx.store.get(id);
    if (!doc) return new Response("Scratchpad not found", { status: 404 });

    const hereDir = path.dirname(fileURLToPath(import.meta.url));
    const templatePath = path.resolve(
      hereDir,
      "../../core/assets/export-template.html",
    );
    if (!fs.existsSync(templatePath)) {
      return new Response("Export template not built yet. Run `npm run build`.", {
        status: 500,
      });
    }

    const snapshot = await buildPortableSnapshot(doc, ctx.prefs.get(), {
      includeAnnotations,
      renderedDiagrams,
      pageId: scope?.pageId,
      blockId: scope?.blockId,
      readSnippet: async (filePath, from, to) => {
        try {
          const full = resolveConfinedFile(filePath, ctx.workspaceRoot);
          const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
          const start = Math.max(1, from ?? 1);
          const end = Math.min(lines.length, to ?? lines.length);
          return from !== undefined || to !== undefined
            ? lines.slice(start - 1, end).join("\n")
            : lines.join("\n");
        } catch {
          return null;
        }
      },
      readImageDataUrl: async (src) => {
        try {
          const full = resolveConfinedFile(src, ctx.workspaceRoot);
          const mime = IMAGE_MIME[path.extname(full).toLowerCase()];
          if (!mime) return null;
          return `data:${mime};base64,${fs.readFileSync(full).toString("base64")}`;
        } catch {
          return null;
        }
      },
      readNoteImageDataUrl: async (relPath) => {
        const file = readNoteImageFile(ctx.dataDir, relPath);
        if (!file) return null;
        return `data:${file.mime};base64,${file.bytes.toString("base64")}`;
      },
    });

    const html = renderExportHtml(fs.readFileSync(templatePath, "utf8"), snapshot);
    const fileName = slugifyFilename(doc.title);
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
      },
    });
  }

  app.get("/api/doc/:id/export", (c) =>
    handleExportRequest(c.req.param("id"), c.req.query("notes") !== "false"),
  );

  app.post("/api/doc/:id/export", async (c) => {
    const body = z
      .object({
        includeAnnotations: z.boolean().optional(),
        renderedDiagrams: z.record(z.string(), z.string()).optional(),
        pageId: z.string().min(1).optional(),
        blockId: z.string().min(1).optional(),
      })
      .parse(await c.req.json());
    return handleExportRequest(
      c.req.param("id"),
      body.includeAnnotations ?? true,
      body.renderedDiagrams,
      { pageId: body.pageId, blockId: body.blockId },
    );
  });

  app.post("/api/doc/:id/revisions/:rev/restore", (c) => {
    const id = c.req.param("id");
    const rev = Number(c.req.param("rev"));
    const doc = ctx.store.restoreRevision(id, rev);
    emit(id, doc.revision, "user");
    return c.json(doc);
  });

  // Serve built standalone SPA assets from dist/web
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webDist = path.resolve(here, "../dist/web");
  app.get("/*", (c) => {
    const reqPath = c.req.path === "/" ? "/index.html" : c.req.path;
    const target = path.resolve(webDist, reqPath.replace(/^\/+/, ""));
    const finalFile =
      safeWithin(target, webDist) && fs.existsSync(target) && fs.statSync(target).isFile()
        ? target
        : path.join(webDist, "index.html");
    if (!fs.existsSync(finalFile)) {
      return c.text("Standalone UI not built yet. Run `npm run build`.", 404);
    }
    const ext = path.extname(finalFile).toLowerCase();
    const ct =
      ext === ".html"
        ? "text/html; charset=utf-8"
        : ext === ".js"
          ? "text/javascript; charset=utf-8"
          : ext === ".css"
            ? "text/css; charset=utf-8"
            : ext === ".svg"
              ? "image/svg+xml"
              : ext === ".ico"
                ? "image/x-icon"
                : ext === ".png"
                  ? "image/png"
                  : ext === ".webp"
                    ? "image/webp"
                    : ext === ".json"
                      ? "application/json; charset=utf-8"
                      : ext === ".woff2"
                        ? "font/woff2"
                        : "application/octet-stream";
    return new Response(fs.readFileSync(finalFile), {
      headers: { "Content-Type": ct },
    });
  });

  return app;
}

export interface ServerInfo {
  pid: number;
  port: number;
  url: string;
  dataDir: string;
  startedAt: number;
}

export function serverInfoPath(dataDir: string): string {
  return path.join(dataDir, "server.json");
}

export function readServerInfo(dataDir: string): ServerInfo | null {
  try {
    const raw = fs.readFileSync(serverInfoPath(dataDir), "utf8");
    const parsed = JSON.parse(raw) as Partial<ServerInfo>;
    if (
      typeof parsed.pid === "number" &&
      typeof parsed.port === "number" &&
      typeof parsed.url === "string" &&
      typeof parsed.dataDir === "string"
    ) {
      return parsed as ServerInfo;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeServerInfo(dataDir: string, info: ServerInfo): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const target = serverInfoPath(dataDir);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(info, null, 2), "utf8");
  fs.renameSync(tmp, target);
}

export function clearServerInfo(dataDir: string, expectedPid?: number): void {
  try {
    if (expectedPid !== undefined) {
      const existing = readServerInfo(dataDir);
      if (existing && existing.pid !== expectedPid) return;
    }
    fs.unlinkSync(serverInfoPath(dataDir));
  } catch {
    // ignore missing file
  }
}

export interface HealthProbeResult {
  status: "scratchpad" | "other" | "unreachable";
  pid?: number;
  dataDir?: string;
}

export async function probeHttpServer(
  port: number,
  timeoutMs = 500,
): Promise<HealthProbeResult> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { status: "other" };
    const body = (await res.json()) as {
      ok?: boolean;
      service?: string;
      pid?: number;
      dataDir?: string;
    };
    if (body?.ok && body?.service === "scratchpad") {
      return { status: "scratchpad", pid: body.pid, dataDir: body.dataDir };
    }
    return { status: "other" };
  } catch {
    return { status: "unreachable" };
  }
}

export function notifyHttpServer(
  baseUrl: string,
  signal: ScratchpadUpdateSignal,
): void {
  if (!baseUrl) return;
  void fetch(`${baseUrl}/api/internal/notify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(signal),
    signal: AbortSignal.timeout(1000),
  }).catch(() => {
    // best-effort live refresh notification
  });
}

export interface StartedHttpServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

export async function startHttpServer(
  ctx: StandaloneContext,
  port = 4319,
  opts?: CreateHttpAppOptions,
): Promise<StartedHttpServer> {
  const app = createHttpApp(ctx, opts);
  return await new Promise<StartedHttpServer>((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
    const onError = (err: Error) => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.off("error", onError);
      const addr = server.address();
      const boundPort =
        addr && typeof addr === "object" ? (addr as AddressInfo).port : port;
      resolve({
        url: `http://127.0.0.1:${boundPort}`,
        port: boundPort,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    };
    server.once("error", onError);
    server.once("listening", onListening);
  });
}

export interface EnsureHttpServerResult {
  url: string;
  port: number;
  mode: "reused" | "daemon" | "in-process";
  close?: () => Promise<void>;
}

function isSameDir(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return path.resolve(a) === path.resolve(b);
}

async function waitForDaemonHealth(
  port: number,
  expectedDataDir: string,
  timeoutMs = 3000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const probe = await probeHttpServer(port, 300);
    if (probe.status === "scratchpad" && isSameDir(probe.dataDir, expectedDataDir)) {
      return true;
    }
    if (probe.status === "other") return false;
    await new Promise((r) => setTimeout(r, 60));
  }
  return false;
}

/**
 * Ensure a local HTTP + SSE UI server is reachable for `ctx.dataDir`.
 * - Reuses an already-running Scratchpad server on `port` if it serves the same `dataDir`.
 * - Otherwise spawns a detached `scratchpad serve --daemon` process (unless `daemon: false`
 *   or `port === 0`) so parallel agents share one persistent UI server that survives any
 *   single agent exiting.
 * - If `port` is occupied by a non-Scratchpad process or a server with a different `dataDir`,
 *   falls back to an in-process server on an OS-assigned ephemeral port so MCP never crashes.
 */
export async function ensureHttpServer(
  ctx: StandaloneContext,
  opts?: {
    port?: number;
    daemon?: boolean;
    defaultAccessMode?: SessionAccessMode;
  },
): Promise<EnsureHttpServerResult> {
  const requestedPort = opts?.port ?? 4319;
  const allowDaemon =
    opts?.daemon !== false &&
    process.env.SCRATCHPAD_NO_DAEMON !== "1" &&
    process.env.SCRATCHPAD_NO_DAEMON?.toLowerCase() !== "true" &&
    requestedPort !== 0;

  if (requestedPort !== 0) {
    const probe = await probeHttpServer(requestedPort);
    if (probe.status === "scratchpad" && isSameDir(probe.dataDir, ctx.dataDir)) {
      return {
        url: `http://127.0.0.1:${requestedPort}`,
        port: requestedPort,
        mode: "reused",
      };
    }
    if (probe.status !== "unreachable") {
      // Port is occupied by another app or a Scratchpad server for a different dataDir.
      const srv = await startHttpServer(ctx, 0);
      return { url: srv.url, port: srv.port, mode: "in-process", close: srv.close };
    }
  }

  if (allowDaemon) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const cliEntry = path.resolve(here, "cli.ts");
    const cliJs = path.resolve(here, "cli.js");
    const entry = fs.existsSync(cliEntry) ? cliEntry : cliJs;
    if (fs.existsSync(entry)) {
      const args = [
        entry,
        "serve",
        "--port",
        String(requestedPort),
        "--daemon",
      ];
      if (opts?.defaultAccessMode) {
        args.push("--permission-mode", opts.defaultAccessMode);
      }
      try {
        const child = spawn(process.execPath, args, {
          detached: true,
          stdio: "ignore",
          env: { ...process.env, SCRATCHPAD_DAEMON_CHILD: "1" },
        });
        child.unref();
        const ready = await waitForDaemonHealth(requestedPort, ctx.dataDir);
        if (ready) {
          return {
            url: `http://127.0.0.1:${requestedPort}`,
            port: requestedPort,
            mode: "daemon",
          };
        }
      } catch {
        // fall through to in-process server
      }
    }
  }

  try {
    const srv = await startHttpServer(ctx, requestedPort);
    return { url: srv.url, port: srv.port, mode: "in-process", close: srv.close };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "EADDRINUSE" && requestedPort !== 0) {
      // Another parallel process may have bound the port while we raced.
      const probe = await probeHttpServer(requestedPort);
      if (probe.status === "scratchpad" && isSameDir(probe.dataDir, ctx.dataDir)) {
        return {
          url: `http://127.0.0.1:${requestedPort}`,
          port: requestedPort,
          mode: "reused",
        };
      }
    }
    const srv = await startHttpServer(ctx, 0);
    return { url: srv.url, port: srv.port, mode: "in-process", close: srv.close };
  }
}
