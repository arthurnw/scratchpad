import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import Database from "better-sqlite3";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  AcceptanceStatusSchema,
  AnnotationAnchorSchema,
  ChecklistStatusSchema,
  InputValueSchema,
  MIGRATIONS,
  ScratchpadBlockSchema,
  ScratchpadPrefsPatchSchema,
  ScratchpadPrefsStore,
  ScratchpadStore,
  ScratchpadTaskSchema,
  TableCellSchema,
  TaskPrioritySchema,
  ToneSchema,
  buildPortableSnapshot,
  renderExportHtml,
  slugifyFilename,
  type ScratchpadUpdateSignal,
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
}): StandaloneContext {
  const dataDir = opts?.dataDir ?? defaultDataDir();
  const workspaceRoot = opts?.workspaceRoot ?? process.cwd();
  fs.mkdirSync(dataDir, { recursive: true });

  const db = new Database(path.join(dataDir, "scratchpad.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  for (const sql of MIGRATIONS) {
    db.exec(sql);
  }

  const store = new ScratchpadStore(db);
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

const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};

export function createHttpApp(ctx: StandaloneContext): Hono {
  const app = new Hono();
  const noteImagesDir = path.join(ctx.dataDir, "note-images");

  function emit(
    threadId: string,
    revision: number,
    source: "agent" | "user",
    autoOpen = false,
  ) {
    ctx.publish({ threadId, revision, source, autoOpen });
  }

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
  app.get("/api/sessions", (c) => c.json(ctx.store.listSessions()));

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
    const block = doc?.blocks.find((b) => b.id === c.req.param("blockId"));
    if (!block) return c.text("Block not found", 404);
    return c.json(block);
  });

  app.put("/api/doc/:id/blocks/:blockId", async (c) => {
    const id = c.req.param("id");
    const blockId = c.req.param("blockId");
    const raw = await c.req.json();
    const block = ScratchpadBlockSchema.parse({ ...raw, id: blockId });
    const doc = ctx.store.upsertBlock(id, { block });
    emit(id, doc.revision, "agent", false);
    return c.json(doc);
  });

  app.delete("/api/doc/:id/blocks/:blockId", (c) => {
    const id = c.req.param("id");
    const doc = ctx.store.removeBlock(id, c.req.param("blockId"));
    if (!doc) return c.text("Scratchpad not found", 404);
    emit(id, doc.revision, "agent", false);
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
      })
      .parse(await c.req.json());
    const doc = ctx.store.toggleChecklistItem(
      id,
      body.blockId,
      body.itemId,
      body.status,
    );
    emit(id, doc.revision, "user");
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
    const match =
      /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(
        body.dataUrl,
      );
    if (!match) return c.text("Unsupported image format", 400);
    const ext = match[1] === "jpeg" ? "jpg" : match[1];
    const buf = Buffer.from(match[2], "base64");
    const clean = id.replace(/[^a-zA-Z0-9_-]/g, "_");
    const dir = path.join(noteImagesDir, clean);
    fs.mkdirSync(dir, { recursive: true });
    const fileName = `${randomUUID().slice(0, 12)}.${ext}`;
    fs.writeFileSync(path.join(dir, fileName), buf);
    return c.json({ path: `note-images/${clean}/${fileName}` });
  });

  app.get("/api/note-image", (c) => {
    const rel = c.req.query("path");
    if (!rel || !rel.startsWith("note-images/")) return c.text("Invalid", 400);
    const full = path.resolve(ctx.dataDir, rel);
    if (!safeWithin(full, noteImagesDir) || !fs.existsSync(full)) {
      return c.text("Not found", 404);
    }
    const mime = IMAGE_MIME[path.extname(full).toLowerCase()] ?? "application/octet-stream";
    return new Response(fs.readFileSync(full), {
      headers: { "Content-Type": mime, "X-Content-Type-Options": "nosniff" },
    });
  });

  app.get("/api/image", (c) => {
    const rawPath = c.req.query("path");
    if (!rawPath) return c.text("Missing path", 400);
    try {
      const full = resolveConfinedFile(rawPath, ctx.workspaceRoot);
      const mime = IMAGE_MIME[path.extname(full).toLowerCase()];
      if (!mime) return c.text("Unsupported image type", 400);
      return new Response(fs.readFileSync(full), {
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
      const full = resolveConfinedFile(rawPath, ctx.workspaceRoot);
      const text = fs.readFileSync(full, "utf8");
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
        try {
          const full = path.resolve(ctx.dataDir, relPath);
          if (!safeWithin(full, noteImagesDir) || !fs.existsSync(full)) {
            return null;
          }
          const mime = IMAGE_MIME[path.extname(full).toLowerCase()] ?? "image/png";
          return `data:${mime};base64,${fs.readFileSync(full).toString("base64")}`;
        } catch {
          return null;
        }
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
    const ext = path.extname(finalFile);
    const ct =
      ext === ".html"
        ? "text/html; charset=utf-8"
        : ext === ".js"
          ? "text/javascript; charset=utf-8"
          : ext === ".css"
            ? "text/css; charset=utf-8"
            : "application/octet-stream";
    return new Response(fs.readFileSync(finalFile), {
      headers: { "Content-Type": ct },
    });
  });

  return app;
}

export function startHttpServer(
  ctx: StandaloneContext,
  port = 4319,
): { url: string; close: () => void } {
  const app = createHttpApp(ctx);
  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => server.close(),
  };
}
