import { randomUUID } from "node:crypto";
import {
  formatChoicePicks,
  formatPendingUserUpdatesNotice,
} from "./format.ts";
import {
  EditKeys,
  PendingTargets,
  clearUserEditKeys,
  mergeBlocksWithUserEdits,
  mergeBlockWithUserEdits,
  mergeLayoutWithUserEdits,
  mergeTasksWithUserEdits,
  recordUserFlagEdit,
  recordUserHashEdit,
  recordUserValueEdit,
} from "./userEdits.ts";
import {
  ScratchpadDocumentSchema,
  SessionAccessModeSchema,
  SessionGrantAccessSchema,
  SessionMetadataPatchSchema,
  SlideshowSlideSchema,
  applyChoicePatch,
  findBlockById,
  forEachBlock,
  mapAllBlocks,
  type AcceptanceStatus,
  type AnnotationAnchor,
  type ChecklistStatus,
  type ChoiceUpdatePatch,
  type InputValue,
  type PageSplitThreshold,
  type ScratchpadAnnotation,
  type ScratchpadBlock,
  type ScratchpadDocument,
  type ScratchpadPage,
  type ScratchpadPendingEdit,
  type ScratchpadRevisionSummary,
  type ScratchpadTask,
  type SessionAccessMode,
  type SessionAccessRequest,
  type SessionAccessRequestStatus,
  type SessionGrant,
  type SessionGrantAccess,
  type SessionMetadata,
  type SessionMetadataPatch,
  type SessionSummary,
  type SlideshowSlide,
  type TaskPriority,
  type Tone,
} from "./schema.ts";

export const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS scratchpad_docs (
    thread_id TEXT PRIMARY KEY,
    doc_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS scratchpad_revisions (
    thread_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    doc_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (thread_id, revision)
  )`,
  `CREATE TABLE IF NOT EXISTS scratchpad_personal_notes (
    thread_id TEXT PRIMARY KEY,
    content_html TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS scratchpad_sessions (
    thread_id TEXT PRIMARY KEY,
    owner TEXT,
    agent TEXT,
    workspace TEXT,
    access_mode TEXT NOT NULL DEFAULT 'read-only',
    tags_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS scratchpad_session_grants (
    thread_id TEXT NOT NULL,
    grantee TEXT NOT NULL,
    access TEXT NOT NULL,
    granted_by TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (thread_id, grantee)
  )`,
  `CREATE TABLE IF NOT EXISTS scratchpad_access_requests (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    requester TEXT NOT NULL,
    access TEXT NOT NULL,
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    resolved_by TEXT
  )`,
];

const MAX_REVISIONS_PER_THREAD = 25;

export interface PersonalNotesRecord {
  html: string;
  updatedAt: string | null;
}

export interface ScratchpadStoreOptions {
  defaultAccessMode?: SessionAccessMode;
}

export interface SessionAccessCheck {
  allowed: boolean;
  reason?: string;
  accessMode: SessionAccessMode;
  owner: string | null;
  required: SessionGrantAccess;
  caller: string | null;
}

export interface ListSessionsOptions {
  caller?: string | null;
  isHuman?: boolean;
  owner?: string;
  agent?: string;
  workspace?: string;
  tag?: string;
  accessMode?: SessionAccessMode;
  search?: string;
}

function collectDocumentSearchText(doc: ScratchpadDocument): string {
  const parts: string[] = [doc.title];
  if (doc.subtitle) parts.push(doc.subtitle);
  for (const t of doc.tasks) {
    parts.push(t.title);
    if (t.detail) parts.push(t.detail);
    if (t.tag) parts.push(t.tag);
  }
  forEachBlock(doc.blocks, (b) => {
    parts.push(b.id);
    if (b.title) parts.push(b.title);
    switch (b.type) {
      case "markdown":
        parts.push(b.content);
        break;
      case "diagram":
        parts.push(b.mermaid);
        if (b.caption) parts.push(b.caption);
        break;
      case "code":
        if (b.path) parts.push(b.path);
        if (b.content) parts.push(b.content);
        break;
      case "diff":
        parts.push(b.path, b.patch);
        break;
      case "checklist":
        for (const it of b.items) {
          parts.push(it.title);
          if (it.detail) parts.push(it.detail);
        }
        break;
      case "table":
        for (const r of b.rows) parts.push(Object.values(r).join(" "));
        break;
      case "metrics":
        for (const it of b.items) parts.push(it.label, String(it.value));
        break;
      case "decision":
        for (const opt of b.options) {
          parts.push(opt.name);
          if (opt.summary) parts.push(opt.summary);
        }
        break;
      case "choices":
        for (const q of b.questions) {
          parts.push(q.question);
          if (q.detail) parts.push(q.detail);
          if (q.tag) parts.push(q.tag);
          if (q.otherText) parts.push(q.otherText);
          for (const opt of q.options) {
            parts.push(opt.label);
            if (opt.description) parts.push(opt.description);
          }
        }
        break;
      case "acceptance":
        for (const it of b.items) {
          parts.push(it.criterion);
          if (it.evidence) parts.push(it.evidence);
        }
        break;
      case "code_tour":
        for (const st of b.steps) parts.push(st.title, st.note);
        break;
      case "slideshow":
        for (const sl of b.slides) {
          parts.push(sl.title);
          if (sl.subtitle) parts.push(sl.subtitle);
          if (sl.note) parts.push(sl.note);
        }
        break;
      case "variants":
        for (const opt of b.options) {
          parts.push(opt.label);
          if (opt.detail) parts.push(opt.detail);
        }
        break;
      case "timeline":
        for (const ev of b.events) {
          parts.push(ev.title);
          if (ev.detail) parts.push(ev.detail);
        }
        break;
      case "board":
        for (const col of b.columns) {
          parts.push(col.title);
          for (const card of col.cards) {
            parts.push(card.title);
            if (card.detail) parts.push(card.detail);
          }
        }
        break;
      default:
        break;
    }
  });
  for (const a of doc.annotations) {
    parts.push(a.body);
    for (const r of a.replies ?? []) parts.push(r.body);
  }
  return parts.join("\n").toLowerCase();
}

export interface SetDocInput {
  title?: string;
  subtitle?: string;
  layout?: string | null;
  pages?: ScratchpadPage[] | null;
  tasks?: ScratchpadTask[];
  blocks: ScratchpadBlock[];
  clearAnnotations?: boolean;
}

export interface UpsertBlockInput {
  block: ScratchpadBlock;
  title?: string;
  subtitle?: string;
  position?: "start" | "end";
  afterBlockId?: string;
  pageId?: string;
  pageTitle?: string;
}

export interface SqliteStatement {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  };
}

/** Minimal synchronous SQLite handle accepted by ScratchpadStore (satisfied by both better-sqlite3 and node:sqlite). */
export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): unknown;
  close?(): void;
}

export class ScratchpadStore {
  private readonly db: SqliteDatabase;
  private readonly defaultAccessMode: SessionAccessMode;
  constructor(db: SqliteDatabase, opts?: ScratchpadStoreOptions) {
    this.db = db;
    this.defaultAccessMode = opts?.defaultAccessMode ?? "read-only";
  }

  getDefaultAccessMode(): SessionAccessMode {
    return this.defaultAccessMode;
  }

  get(threadId: string): ScratchpadDocument | null {
    const row = this.db
      .prepare("SELECT doc_json FROM scratchpad_docs WHERE thread_id = ?")
      .get(threadId) as { doc_json: string } | undefined;
    if (!row) return null;
    try {
      const parsed = ScratchpadDocumentSchema.safeParse(JSON.parse(row.doc_json));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  getSessionMeta(threadId: string): SessionMetadata | null {
    const row = this.db
      .prepare(
        `SELECT thread_id, owner, agent, workspace, access_mode, tags_json, created_at, updated_at
         FROM scratchpad_sessions WHERE thread_id = ?`,
      )
      .get(threadId) as
      | {
          thread_id: string;
          owner: string | null;
          agent: string | null;
          workspace: string | null;
          access_mode: string;
          tags_json: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(row.tags_json);
      if (Array.isArray(parsed)) tags = parsed.filter((x): x is string => typeof x === "string");
    } catch {
      tags = [];
    }
    const modeParsed = SessionAccessModeSchema.safeParse(row.access_mode);
    return {
      sessionId: row.thread_id,
      owner: row.owner ?? null,
      agent: row.agent ?? null,
      workspace: row.workspace ?? null,
      accessMode: modeParsed.success ? modeParsed.data : this.defaultAccessMode,
      tags,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  ensureSessionMeta(
    threadId: string,
    init?: {
      owner?: string | null;
      agent?: string | null;
      workspace?: string | null;
      accessMode?: SessionAccessMode;
      tags?: string[];
    },
  ): SessionMetadata {
    const existing = this.getSessionMeta(threadId);
    const now = new Date().toISOString();
    if (!existing) {
      const owner = init?.owner?.trim() || null;
      const agent = init?.agent?.trim() || null;
      const workspace = init?.workspace?.trim() || null;
      const accessMode = init?.accessMode ?? this.defaultAccessMode;
      const tags = init?.tags ?? [];
      this.db
        .prepare(
          `INSERT INTO scratchpad_sessions (thread_id, owner, agent, workspace, access_mode, tags_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(threadId, owner, agent, workspace, accessMode, JSON.stringify(tags), now, now);
      return {
        sessionId: threadId,
        owner,
        agent,
        workspace,
        accessMode,
        tags,
        createdAt: now,
        updatedAt: now,
      };
    }

    // Backfill missing metadata fields on an existing unowned session without clobbering explicit values
    const nextOwner = existing.owner ?? (init?.owner?.trim() || null);
    const nextAgent = existing.agent ?? (init?.agent?.trim() || null);
    const nextWorkspace = existing.workspace ?? (init?.workspace?.trim() || null);
    if (
      nextOwner !== existing.owner ||
      nextAgent !== existing.agent ||
      nextWorkspace !== existing.workspace
    ) {
      this.db
        .prepare(
          `UPDATE scratchpad_sessions
           SET owner = ?, agent = ?, workspace = ?, updated_at = ?
           WHERE thread_id = ?`,
        )
        .run(nextOwner, nextAgent, nextWorkspace, now, threadId);
      return {
        ...existing,
        owner: nextOwner,
        agent: nextAgent,
        workspace: nextWorkspace,
        updatedAt: now,
      };
    }
    return existing;
  }

  updateSessionMeta(threadId: string, patch: SessionMetadataPatch): SessionMetadata {
    const validated = SessionMetadataPatchSchema.parse(patch);
    const cur = this.ensureSessionMeta(threadId);
    const now = new Date().toISOString();
    const next: SessionMetadata = {
      ...cur,
      owner: validated.owner !== undefined ? validated.owner : cur.owner,
      agent: validated.agent !== undefined ? validated.agent : cur.agent,
      workspace: validated.workspace !== undefined ? validated.workspace : cur.workspace,
      accessMode: validated.accessMode ?? cur.accessMode,
      tags: validated.tags ?? cur.tags,
      updatedAt: now,
    };
    this.db
      .prepare(
        `UPDATE scratchpad_sessions
         SET owner = ?, agent = ?, workspace = ?, access_mode = ?, tags_json = ?, updated_at = ?
         WHERE thread_id = ?`,
      )
      .run(
        next.owner,
        next.agent,
        next.workspace,
        next.accessMode,
        JSON.stringify(next.tags),
        next.updatedAt,
        threadId,
      );
    return next;
  }

  listGrants(threadId: string): SessionGrant[] {
    const rows = this.db
      .prepare(
        `SELECT thread_id, grantee, access, granted_by, created_at
         FROM scratchpad_session_grants
         WHERE thread_id = ?
         ORDER BY created_at ASC`,
      )
      .all(threadId) as Array<{
      thread_id: string;
      grantee: string;
      access: string;
      granted_by: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      sessionId: r.thread_id,
      grantee: r.grantee,
      access: SessionGrantAccessSchema.parse(r.access),
      grantedBy: r.granted_by ?? null,
      createdAt: r.created_at,
    }));
  }

  grantAccess(
    threadId: string,
    grantee: string,
    access: SessionGrantAccess,
    grantedBy?: string | null,
  ): SessionGrant {
    const cleanGrantee = grantee.trim();
    if (!cleanGrantee) throw new Error("grantee is required");
    const validAccess = SessionGrantAccessSchema.parse(access);
    this.ensureSessionMeta(threadId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO scratchpad_session_grants (thread_id, grantee, access, granted_by, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(thread_id, grantee) DO UPDATE SET
           access = excluded.access,
           granted_by = excluded.granted_by,
           created_at = excluded.created_at`,
      )
      .run(threadId, cleanGrantee, validAccess, grantedBy ?? null, now);
    return {
      sessionId: threadId,
      grantee: cleanGrantee,
      access: validAccess,
      grantedBy: grantedBy ?? null,
      createdAt: now,
    };
  }

  revokeAccess(threadId: string, grantee: string): boolean {
    const res = this.db
      .prepare(
        "DELETE FROM scratchpad_session_grants WHERE thread_id = ? AND grantee = ?",
      )
      .run(threadId, grantee.trim());
    return res.changes > 0;
  }

  requestAccess(
    threadId: string,
    requester: string,
    access: SessionGrantAccess,
    reason?: string,
  ): SessionAccessRequest {
    const cleanRequester = requester.trim();
    if (!cleanRequester) throw new Error("requester is required");
    const validAccess = SessionGrantAccessSchema.parse(access);

    // Reuse an existing pending request from the same requester if already open
    const existing = this.db
      .prepare(
        `SELECT id, thread_id, requester, access, reason, status, created_at, resolved_at, resolved_by
         FROM scratchpad_access_requests
         WHERE thread_id = ? AND requester = ? AND status = 'pending'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(threadId, cleanRequester) as
      | {
          id: string;
          thread_id: string;
          requester: string;
          access: string;
          reason: string | null;
          status: string;
          created_at: string;
          resolved_at: string | null;
          resolved_by: string | null;
        }
      | undefined;

    if (existing) {
      const upgradedAccess =
        existing.access === "write" || validAccess === "write" ? "write" : "read";
      const nextReason = reason?.trim() || existing.reason || undefined;
      this.db
        .prepare(
          "UPDATE scratchpad_access_requests SET access = ?, reason = ? WHERE id = ?",
        )
        .run(upgradedAccess, nextReason ?? null, existing.id);
      return {
        id: existing.id,
        sessionId: existing.thread_id,
        requester: existing.requester,
        access: upgradedAccess,
        ...(nextReason ? { reason: nextReason } : {}),
        status: "pending",
        createdAt: existing.created_at,
      };
    }

    const id = `req_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const cleanReason = reason?.trim() || undefined;
    this.db
      .prepare(
        `INSERT INTO scratchpad_access_requests (id, thread_id, requester, access, reason, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(id, threadId, cleanRequester, validAccess, cleanReason ?? null, now);
    return {
      id,
      sessionId: threadId,
      requester: cleanRequester,
      access: validAccess,
      ...(cleanReason ? { reason: cleanReason } : {}),
      status: "pending",
      createdAt: now,
    };
  }

  listAccessRequests(
    threadId: string,
    status: SessionAccessRequestStatus | "all" = "pending",
  ): SessionAccessRequest[] {
    const sql =
      status === "all"
        ? `SELECT id, thread_id, requester, access, reason, status, created_at, resolved_at, resolved_by
           FROM scratchpad_access_requests
           WHERE thread_id = ?
           ORDER BY created_at DESC`
        : `SELECT id, thread_id, requester, access, reason, status, created_at, resolved_at, resolved_by
           FROM scratchpad_access_requests
           WHERE thread_id = ? AND status = ?
           ORDER BY created_at DESC`;
    const rows = (
      status === "all"
        ? this.db.prepare(sql).all(threadId)
        : this.db.prepare(sql).all(threadId, status)
    ) as Array<{
      id: string;
      thread_id: string;
      requester: string;
      access: string;
      reason: string | null;
      status: string;
      created_at: string;
      resolved_at: string | null;
      resolved_by: string | null;
    }>;
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.thread_id,
      requester: r.requester,
      access: SessionGrantAccessSchema.parse(r.access),
      ...(r.reason ? { reason: r.reason } : {}),
      status: r.status as SessionAccessRequestStatus,
      createdAt: r.created_at,
      ...(r.resolved_at ? { resolvedAt: r.resolved_at } : {}),
      ...(r.resolved_by ? { resolvedBy: r.resolved_by } : {}),
    }));
  }

  resolveAccessRequest(
    threadId: string,
    requestId: string,
    decision: "approved" | "denied",
    resolvedBy?: string | null,
  ): { request: SessionAccessRequest; grant?: SessionGrant } {
    const row = this.db
      .prepare(
        `SELECT id, thread_id, requester, access, reason, status, created_at
         FROM scratchpad_access_requests
         WHERE id = ? AND thread_id = ?`,
      )
      .get(requestId, threadId) as
      | {
          id: string;
          thread_id: string;
          requester: string;
          access: string;
          reason: string | null;
          status: string;
          created_at: string;
        }
      | undefined;
    if (!row) throw new Error(`Access request "${requestId}" not found for session "${threadId}"`);

    const now = new Date().toISOString();
    const resolver = resolvedBy ?? null;
    this.db
      .prepare(
        `UPDATE scratchpad_access_requests
         SET status = ?, resolved_at = ?, resolved_by = ?
         WHERE id = ?`,
      )
      .run(decision, now, resolver, requestId);

    const access = SessionGrantAccessSchema.parse(row.access);
    let grant: SessionGrant | undefined;
    if (decision === "approved") {
      grant = this.grantAccess(threadId, row.requester, access, resolver);
    }

    return {
      request: {
        id: row.id,
        sessionId: row.thread_id,
        requester: row.requester,
        access,
        ...(row.reason ? { reason: row.reason } : {}),
        status: decision,
        createdAt: row.created_at,
        resolvedAt: now,
        ...(resolver ? { resolvedBy: resolver } : {}),
      },
      ...(grant ? { grant } : {}),
    };
  }

  checkAccess(
    threadId: string,
    caller: string | null | undefined,
    required: SessionGrantAccess,
    opts?: { isHuman?: boolean },
  ): SessionAccessCheck {
    const normCaller = caller?.trim() || null;
    const meta = this.getSessionMeta(threadId);
    const accessMode: SessionAccessMode = meta?.accessMode ?? this.defaultAccessMode;
    const owner = meta?.owner ?? null;

    if (opts?.isHuman) {
      return { allowed: true, accessMode, owner, required, caller: normCaller };
    }

    // Session does not exist yet — allow creation
    if (!meta) {
      return { allowed: true, accessMode, owner, required, caller: normCaller };
    }

    // Owner always has full read/write access
    if (owner && normCaller === owner) {
      return { allowed: true, accessMode, owner, required, caller: normCaller };
    }

    // Explicit grant (caller-specific or wildcard "*")
    const grants = this.listGrants(threadId);
    const matching = grants.find(
      (g) => (normCaller && g.grantee === normCaller) || g.grantee === "*",
    );
    if (
      matching &&
      (matching.access === "write" || (matching.access === "read" && required === "read"))
    ) {
      return { allowed: true, accessMode, owner, required, caller: normCaller };
    }

    if (accessMode === "open") {
      return { allowed: true, accessMode, owner, required, caller: normCaller };
    }

    // Legacy ownerless sessions allow anonymous local access unless locked to private
    if (!owner && normCaller === null && accessMode !== "private") {
      return { allowed: true, accessMode, owner, required, caller: normCaller };
    }

    if (accessMode === "read-only" && required === "read") {
      return { allowed: true, accessMode, owner, required, caller: normCaller };
    }

    const ownerNote = owner ? ` (owned by "${owner}")` : "";
    return {
      allowed: false,
      reason: `Session "${threadId}" is ${accessMode}${ownerNote}; ${required} access requires permission.`,
      accessMode,
      owner,
      required,
      caller: normCaller,
    };
  }

  listSessions(opts?: ListSessionsOptions): SessionSummary[] {
    const rows = this.db
      .prepare(
        "SELECT thread_id, doc_json, updated_at FROM scratchpad_docs ORDER BY updated_at DESC",
      )
      .all() as Array<{ thread_id: string; doc_json: string; updated_at: string }>;
    const out: SessionSummary[] = [];
    for (const row of rows) {
      try {
        const parsed = ScratchpadDocumentSchema.safeParse(JSON.parse(row.doc_json));
        if (!parsed.success) continue;
        const d = parsed.data;
        const meta = this.getSessionMeta(d.threadId);
        const accessMode: SessionAccessMode = meta?.accessMode ?? this.defaultAccessMode;
        const owner = meta?.owner ?? null;
        const agent = meta?.agent ?? null;
        const workspace = meta?.workspace ?? null;
        const tags = meta?.tags ?? [];
        const createdAt = meta?.createdAt ?? d.updatedAt;

        if (opts?.owner && owner !== opts.owner) continue;
        if (opts?.agent && agent !== opts.agent) continue;
        if (opts?.workspace && !(workspace ?? "").toLowerCase().includes(opts.workspace.toLowerCase())) {
          continue;
        }
        if (opts?.accessMode && accessMode !== opts.accessMode) continue;
        if (opts?.tag && !tags.includes(opts.tag)) continue;

        const canRead = this.checkAccess(d.threadId, opts?.caller, "read", {
          isHuman: opts?.isHuman,
        }).allowed;

        const q = opts?.search?.trim().toLowerCase();
        if (q) {
          const metaHaystack = [
            d.threadId,
            owner ?? "",
            agent ?? "",
            workspace ?? "",
            ...tags,
          ]
            .join("\n")
            .toLowerCase();
          const matchedMeta = metaHaystack.includes(q);
          const matchedContent =
            !matchedMeta && canRead && collectDocumentSearchText(d).includes(q);
          if (!matchedMeta && !matchedContent) continue;
        }
        const grants = this.listGrants(d.threadId).map((g) => ({
          grantee: g.grantee,
          access: g.access,
        }));
        const pendingRequestCount = this.listAccessRequests(d.threadId, "pending").length;

        out.push({
          id: d.threadId,
          title: canRead ? d.title : "(private)",
          ...(canRead && d.subtitle ? { subtitle: d.subtitle } : {}),
          blockCount: canRead ? d.blocks.length : 0,
          taskCount: canRead ? d.tasks.length : 0,
          openNoteCount: canRead
            ? d.annotations.filter((a) => !a.resolved).length
            : 0,
          revision: d.revision,
          createdAt,
          updatedAt: d.updatedAt,
          owner,
          agent,
          workspace,
          accessMode,
          tags,
          grants,
          pendingRequestCount,
        });
      } catch {
        // skip corrupt rows
      }
    }
    return out;
  }

  private save(doc: ScratchpadDocument): ScratchpadDocument {
    const validated = ScratchpadDocumentSchema.parse(doc);
    // Strip explicit undefined properties so strict JSON-RPC validators never reject the return value
    const json = JSON.stringify(validated);
    this.db
      .prepare(
        `INSERT INTO scratchpad_docs (thread_id, doc_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET
           doc_json = excluded.doc_json,
           updated_at = excluded.updated_at`,
      )
      .run(validated.threadId, json, validated.updatedAt);

    // Record revision snapshot for undo/redo and version history
    this.db
      .prepare(
        `INSERT OR REPLACE INTO scratchpad_revisions (thread_id, revision, doc_json, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(validated.threadId, validated.revision, json, validated.updatedAt);

    this.db
      .prepare(
        `DELETE FROM scratchpad_revisions
         WHERE thread_id = ?
           AND revision NOT IN (
             SELECT revision FROM scratchpad_revisions
             WHERE thread_id = ?
             ORDER BY revision DESC
             LIMIT ?
           )`,
      )
      .run(validated.threadId, validated.threadId, MAX_REVISIONS_PER_THREAD);

    this.ensureSessionMeta(validated.threadId);
    return JSON.parse(json) as ScratchpadDocument;
  }

  listRevisions(threadId: string): ScratchpadRevisionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT revision, doc_json, created_at
         FROM scratchpad_revisions
         WHERE thread_id = ?
         ORDER BY revision DESC
         LIMIT ?`,
      )
      .all(threadId, MAX_REVISIONS_PER_THREAD) as Array<{
      revision: number;
      doc_json: string;
      created_at: string;
    }>;
    const out: ScratchpadRevisionSummary[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.doc_json) as {
          title?: string;
          blocks?: unknown[];
        };
        out.push({
          revision: row.revision,
          title: typeof parsed.title === "string" ? parsed.title : "Scratchpad",
          blockCount: Array.isArray(parsed.blocks) ? parsed.blocks.length : 0,
          updatedAt: row.created_at,
        });
      } catch {
        // skip corrupt rows
      }
    }
    return out;
  }

  restoreRevision(threadId: string, targetRevision: number): ScratchpadDocument {
    const row = this.db
      .prepare(
        `SELECT doc_json FROM scratchpad_revisions WHERE thread_id = ? AND revision = ?`,
      )
      .get(threadId, targetRevision) as { doc_json: string } | undefined;
    if (!row) {
      throw new Error(`Revision ${targetRevision} not found`);
    }
    const existing = this.get(threadId);
    const snapshot = ScratchpadDocumentSchema.parse(JSON.parse(row.doc_json));
    const nextRev = Math.max(existing?.revision ?? 0, snapshot.revision) + 1;
    const restored: ScratchpadDocument = {
      ...snapshot,
      revision: nextRev,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    };
    // Save directly to scratchpad_docs (and record new revision)
    return this.save(restored);
  }

  delete(threadId: string): boolean {
    this.db
      .prepare("DELETE FROM scratchpad_revisions WHERE thread_id = ?")
      .run(threadId);
    this.db
      .prepare("DELETE FROM scratchpad_session_grants WHERE thread_id = ?")
      .run(threadId);
    this.db
      .prepare("DELETE FROM scratchpad_access_requests WHERE thread_id = ?")
      .run(threadId);
    this.db
      .prepare("DELETE FROM scratchpad_sessions WHERE thread_id = ?")
      .run(threadId);
    const res = this.db
      .prepare("DELETE FROM scratchpad_docs WHERE thread_id = ?")
      .run(threadId);
    return res.changes > 0;
  }

  getPersonalNotes(threadId: string): PersonalNotesRecord {
    const row = this.db
      .prepare(
        "SELECT content_html, updated_at FROM scratchpad_personal_notes WHERE thread_id = ?",
      )
      .get(threadId) as { content_html: string; updated_at: string } | undefined;
    if (!row) return { html: "", updatedAt: null };
    return { html: row.content_html, updatedAt: row.updated_at };
  }

  savePersonalNotes(threadId: string, html: string): PersonalNotesRecord {
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO scratchpad_personal_notes (thread_id, content_html, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET
           content_html = excluded.content_html,
           updated_at = excluded.updated_at`,
      )
      .run(threadId, html, updatedAt);
    return { html, updatedAt };
  }

  deletePersonalNotes(threadId: string): boolean {
    const res = this.db
      .prepare("DELETE FROM scratchpad_personal_notes WHERE thread_id = ?")
      .run(threadId);
    return res.changes > 0;
  }

  setDoc(threadId: string, input: SetDocInput): ScratchpadDocument {
    const existing = this.get(threadId);
    const now = new Date().toISOString();
    const revision = (existing?.revision ?? 0) + 1;

    // Preserve annotations unless explicitly cleared
    const annotations = input.clearAnnotations
      ? []
      : existing?.annotations ?? [];

    const existingPending = existing?.pendingEdits ?? [];
    let userEditedFields = existing?.userEditedFields;

    const rawNextLayout =
      input.layout === null
        ? undefined
        : input.layout !== undefined
          ? input.layout
          : existing?.layout;

    const layoutMerged = mergeLayoutWithUserEdits(
      rawNextLayout,
      existing?.layout,
      userEditedFields,
      existingPending,
    );
    const nextLayout = layoutMerged.layout;
    userEditedFields = layoutMerged.userEditedFields;

    const nextPages =
      input.pages === null
        ? undefined
        : input.pages !== undefined
          ? input.pages
          : existing?.pages;

    let nextTasks = existing?.tasks ?? [];
    if (input.tasks !== undefined) {
      const tasksMerged = mergeTasksWithUserEdits(
        input.tasks,
        existing?.tasks ?? [],
        userEditedFields,
        existingPending,
      );
      nextTasks = tasksMerged.tasks;
      userEditedFields = tasksMerged.userEditedFields;
    }

    const blocksMerged = mergeBlocksWithUserEdits(
      input.blocks,
      existing?.blocks ?? [],
      userEditedFields,
      existingPending,
    );
    userEditedFields = blocksMerged.userEditedFields;

    const hasUnreadUserEdits =
      existing?.userMutatedSinceAgentRead === true ||
      existingPending.length > 0;

    return this.save({
      threadId,
      title: input.title ?? existing?.title ?? "Scratchpad",
      subtitle:
        input.subtitle !== undefined ? input.subtitle : existing?.subtitle,
      ...(nextLayout !== undefined ? { layout: nextLayout } : {}),
      ...(nextPages !== undefined ? { pages: nextPages } : {}),
      tasks: nextTasks,
      blocks: blocksMerged.blocks,
      annotations,
      pendingEdits: existingPending,
      ...(userEditedFields !== undefined ? { userEditedFields } : {}),
      revision,
      updatedAt: now,
      lastAgentReadRevision: hasUnreadUserEdits
        ? (existing?.lastAgentReadRevision ?? 0)
        : revision,
      userMutatedSinceAgentRead: hasUnreadUserEdits,
    });
  }

  upsertBlock(
    threadId: string,
    input: UpsertBlockInput,
    byAgent = true,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    const now = new Date().toISOString();
    const blocks = existing ? [...existing.blocks] : [];
    const idx = blocks.findIndex((b) => b.id === input.block.id);
    let updatedNested = false;
    let userEditedFields = existing?.userEditedFields;
    let incomingBlock = input.block;

    if (byAgent && existing) {
      const prevBlock =
        idx >= 0 ? blocks[idx] : findBlockById(blocks, input.block.id);
      if (prevBlock) {
        const merged = mergeBlockWithUserEdits(
          input.block,
          prevBlock,
          userEditedFields,
          existing.pendingEdits ?? [],
        );
        incomingBlock = merged.block;
        userEditedFields = merged.userEditedFields;
      }
    }

    if (idx >= 0) {
      blocks[idx] = incomingBlock;
    } else if (
      incomingBlock.type !== "slideshow" &&
      findBlockById(blocks, incomingBlock.id)
    ) {
      const next = mapAllBlocks(blocks, (b) =>
        b.id === incomingBlock.id ? incomingBlock : b,
      );
      blocks.splice(0, blocks.length, ...next);
      updatedNested = true;
    } else if (input.afterBlockId) {
      const afterIdx = blocks.findIndex((b) => b.id === input.afterBlockId);
      if (afterIdx >= 0) {
        blocks.splice(afterIdx + 1, 0, incomingBlock);
      } else {
        blocks.push(incomingBlock);
      }
    } else if (input.position === "start") {
      blocks.unshift(incomingBlock);
    } else {
      blocks.push(incomingBlock);
    }

    let pages = existing?.pages ? existing.pages.map((p) => ({ ...p, blockIds: [...p.blockIds] })) : undefined;
    if (input.pageId && !updatedNested) {
      if (!pages) {
        // Auto-seed an Overview page for any pre-existing blocks so nothing disappears
        const existingIds = (existing?.blocks ?? [])
          .map((b) => b.id)
          .filter((id) => id !== input.block.id);
        pages =
          existingIds.length > 0
            ? [
                {
                  id: "overview",
                  title: "Overview",
                  ...(existing?.layout ? { layout: existing.layout } : {}),
                  blockIds: existingIds,
                },
              ]
            : [];
      }
      let targetPage = pages.find((p) => p.id === input.pageId);
      if (!targetPage) {
        targetPage = {
          id: input.pageId,
          title:
            input.pageTitle?.trim() ||
            input.pageId
              .replace(/[-_]+/g, " ")
              .replace(/\b\w/g, (c) => c.toUpperCase()),
          blockIds: [],
        };
        pages.push(targetPage);
      } else if (input.pageTitle?.trim()) {
        targetPage.title = input.pageTitle.trim();
      }
      if (!targetPage.blockIds.includes(input.block.id)) {
        if (input.afterBlockId) {
          const pageAfterIdx = targetPage.blockIds.indexOf(input.afterBlockId);
          if (pageAfterIdx >= 0) {
            targetPage.blockIds.splice(pageAfterIdx + 1, 0, input.block.id);
          } else {
            targetPage.blockIds.push(input.block.id);
          }
        } else if (input.position === "start") {
          targetPage.blockIds.unshift(input.block.id);
        } else {
          targetPage.blockIds.push(input.block.id);
        }
      }
    }

    const baseDoc: ScratchpadDocument = existing ?? {
      threadId,
      title: input.title ?? "Scratchpad",
      tasks: [],
      blocks: [],
      annotations: [],
      pendingEdits: [],
      revision: 0,
      updatedAt: now,
      lastAgentReadRevision: 0,
      userMutatedSinceAgentRead: false,
    };

    const blockTitle = incomingBlock.title?.trim() || incomingBlock.id;
    const isUpdate = idx >= 0 || updatedNested;
    if (!byAgent && !isUpdate) {
      userEditedFields = recordUserFlagEdit(
        userEditedFields,
        EditKeys.blockAdded(incomingBlock.id),
      );
    }
    const pendingEdits = byAgent
      ? (existing?.pendingEdits ?? [])
      : this.pushEdit(
          baseDoc,
          {
            target: incomingBlock.id,
            summary: isUpdate
              ? `Updated ${incomingBlock.type} block "${blockTitle}"`
              : `Added ${incomingBlock.type} block "${blockTitle}"`,
          },
          isUpdate ? `block-update:${incomingBlock.id}` : undefined,
        );

    const revision = (existing?.revision ?? 0) + 1;
    return this.save({
      threadId,
      title: input.title ?? existing?.title ?? "Scratchpad",
      subtitle:
        input.subtitle !== undefined ? input.subtitle : existing?.subtitle,
      ...(existing?.layout !== undefined ? { layout: existing.layout } : {}),
      ...(pages !== undefined ? { pages } : {}),
      tasks: existing?.tasks ?? [],
      blocks,
      annotations: existing?.annotations ?? [],
      pendingEdits,
      ...(userEditedFields !== undefined ? { userEditedFields } : {}),
      revision,
      updatedAt: now,
      lastAgentReadRevision: byAgent
        ? revision
        : (existing?.lastAgentReadRevision ?? 0),
      userMutatedSinceAgentRead: byAgent
        ? (existing?.userMutatedSinceAgentRead ?? false)
        : true,
    });
  }

  removeBlock(
    threadId: string,
    blockId: string,
    byAgent = true,
  ): ScratchpadDocument | null {
    const existing = this.get(threadId);
    if (!existing) return null;
    const removed = existing.blocks.find((b) => b.id === blockId);
    const blocks = existing.blocks.filter((b) => b.id !== blockId);
    const pages = existing.pages
      ?.map((p) => ({
        ...p,
        blockIds: p.blockIds.filter((id) => id !== blockId),
      }))
      .filter((p) => p.blockIds.length > 0 || (p.layout && p.layout.trim().length > 0));
    const userEditedFields = clearUserEditKeys(
      existing.userEditedFields,
      (k) => EditKeys.isBlockKey(k, blockId),
    );
    const pendingEdits =
      byAgent || !removed
        ? existing.pendingEdits ?? []
        : this.pushEdit(existing, {
            target: blockId,
            summary: `Removed ${removed.type} block "${removed.title?.trim() || removed.id}"`,
          });
    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      ...(pages !== undefined ? { pages } : {}),
      blocks,
      pendingEdits,
      userEditedFields,
      revision,
      updatedAt: new Date().toISOString(),
      lastAgentReadRevision: byAgent
        ? revision
        : existing.lastAgentReadRevision,
      userMutatedSinceAgentRead: byAgent
        ? existing.userMutatedSinceAgentRead
        : true,
    });
  }

  reorderBlocks(
    threadId: string,
    blockIds: string[],
    pageId?: string,
    byAgent = false,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) {
      throw new Error(`Scratchpad not found for thread ${threadId}`);
    }

    let nextBlocks = [...existing.blocks];
    let nextPages = existing.pages
      ? existing.pages.map((p) => ({ ...p, blockIds: [...p.blockIds] }))
      : undefined;

    if (pageId && nextPages) {
      const targetPage = nextPages.find((p) => p.id === pageId);
      if (targetPage) {
        const present = new Set(targetPage.blockIds);
        const ordered: string[] = [];
        const seen = new Set<string>();
        for (const id of blockIds) {
          if (present.has(id) && !seen.has(id)) {
            ordered.push(id);
            seen.add(id);
          }
        }
        for (const id of targetPage.blockIds) {
          if (!seen.has(id)) ordered.push(id);
        }
        targetPage.blockIds = ordered;
      }
    } else {
      const byId = new Map(existing.blocks.map((b) => [b.id, b]));
      const ordered: ScratchpadBlock[] = [];
      const seen = new Set<string>();
      for (const id of blockIds) {
        const block = byId.get(id);
        if (block && !seen.has(id)) {
          ordered.push(block);
          seen.add(id);
        }
      }
      for (const b of existing.blocks) {
        if (!seen.has(b.id)) ordered.push(b);
      }
      nextBlocks = ordered;
    }

    const pendingEdits = byAgent
      ? existing.pendingEdits ?? []
      : this.pushEdit(
          existing,
          {
            target: pageId ? `page:${pageId}` : "__canvas__",
            summary: pageId
              ? `Reordered blocks on tab "${pageId}"`
              : "Reordered blocks",
          },
          pageId ? `blocks-reorder:${pageId}` : "blocks-reorder",
        );

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      ...(nextPages !== undefined ? { pages: nextPages } : {}),
      blocks: nextBlocks,
      pendingEdits,
      revision,
      updatedAt: new Date().toISOString(),
      lastAgentReadRevision: byAgent ? revision : existing.lastAgentReadRevision,
      userMutatedSinceAgentRead: byAgent
        ? existing.userMutatedSinceAgentRead
        : true,
    });
  }

  private pushEdit(
    existing: ScratchpadDocument,
    edit: Omit<ScratchpadPendingEdit, "id" | "createdAt" | "coalesceKey">,
    coalesceKey?: string,
  ): ScratchpadPendingEdit[] {
    const entry: ScratchpadPendingEdit = {
      id: `edit_${randomUUID().slice(0, 8)}`,
      target: edit.target,
      ...(coalesceKey ? { coalesceKey } : {}),
      summary: edit.summary,
      ...(edit.before !== undefined ? { before: edit.before.slice(0, 2000) } : {}),
      ...(edit.after !== undefined ? { after: edit.after.slice(0, 2000) } : {}),
      createdAt: new Date().toISOString(),
    };
    const list = [...(existing.pendingEdits ?? [])];
    if (coalesceKey) {
      const idx = list.findIndex(
        (e) => (e.coalesceKey ?? e.target) === coalesceKey,
      );
      if (idx >= 0) {
        const origBefore = list[idx].before;
        // If user reverted back to the original value, drop the no-op edit
        if (
          origBefore !== undefined &&
          entry.after !== undefined &&
          origBefore === entry.after
        ) {
          list.splice(idx, 1);
          return list;
        }
        list[idx] = {
          ...entry,
          ...(origBefore !== undefined ? { before: origBefore } : {}),
        };
        return list;
      }
    }
    list.push(entry);
    return list.slice(-200);
  }

  toggleChecklistItem(
    threadId: string,
    blockId: string,
    itemId: string,
    status: ChecklistStatus,
    byAgent = false,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const targetBlock = findBlockById(existing.blocks, blockId);
    if (targetBlock?.type === "checklist" && targetBlock.source === "tasks") {
      return this.updateTask(threadId, itemId, { status }, byAgent);
    }

    let foundTitle = "";
    let prevStatus: ChecklistStatus = "todo";
    let found = false;
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "checklist") return block;
      return {
        ...block,
        items: block.items.map((item) => {
          if (item.id !== itemId) return item;
          found = true;
          foundTitle = item.title;
          prevStatus = item.status;
          return { ...item, status };
        }),
      };
    });

    if (!found) {
      throw new Error(`Checklist item "${itemId}" not found in block "${blockId}"`);
    }

    const userEditedFields = byAgent
      ? clearUserEditKeys(
          existing.userEditedFields,
          (k) => k === EditKeys.checklistItemStatus(blockId, itemId),
        )
      : recordUserValueEdit(
          existing.userEditedFields,
          EditKeys.checklistItemStatus(blockId, itemId),
          prevStatus,
          status,
        );

    const pendingEdits = byAgent
      ? existing.pendingEdits ?? []
      : this.pushEdit(
          existing,
          {
            target: PendingTargets.checklist(blockId),
            summary: `"${foundTitle}" (${itemId}): status`,
            before: prevStatus,
            after: status,
          },
          `checklist (${blockId})::${itemId}`,
        );

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision,
      updatedAt: new Date().toISOString(),
      ...(byAgent
        ? { lastAgentReadRevision: revision }
        : { userMutatedSinceAgentRead: true }),
    });
  }

  editChecklist(
    threadId: string,
    blockId: string,
    action:
      | { kind: "add"; title: string; detail?: string; tag?: string }
      | {
          kind: "edit";
          itemId: string;
          title: string;
          detail?: string;
          tag?: string;
        }
      | { kind: "remove"; itemId: string }
      | { kind: "reorder"; itemIds: string[] },
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let summary = "";
    let before: string | undefined;
    let after: string | undefined;
    let addedItemId: string | undefined;
    let found = false;

    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "checklist") return block;
      found = true;
      if (action.kind === "add") {
        const newId = `item_${randomUUID().slice(0, 6)}`;
        addedItemId = newId;
        summary = `Added checklist item: "${action.title.trim()}"`;
        after = action.title.trim();
        return {
          ...block,
          items: [
            ...block.items,
            {
              id: newId,
              title: action.title.trim(),
              ...(action.detail?.trim() ? { detail: action.detail.trim() } : {}),
              ...(action.tag?.trim() ? { tag: action.tag.trim() } : {}),
              status: "todo" as const,
            },
          ],
        };
      }
      if (action.kind === "remove") {
        const removed = block.items.find((i) => i.id === action.itemId);
        summary = `Removed checklist item: "${removed?.title ?? action.itemId}"`;
        before = removed?.title;
        return {
          ...block,
          items: block.items.filter((i) => i.id !== action.itemId),
        };
      }
      if (action.kind === "reorder") {
        const byId = new Map(block.items.map((i) => [i.id, i]));
        const reordered = action.itemIds
          .map((id) => byId.get(id))
          .filter((i): i is (typeof block.items)[number] => i !== undefined);
        for (const item of block.items) {
          if (!action.itemIds.includes(item.id)) reordered.push(item);
        }
        summary = "Reordered checklist items";
        return { ...block, items: reordered };
      }
      const prev = block.items.find((i) => i.id === action.itemId);
      before = prev?.title;
      after = action.title.trim();
      summary = `Edited checklist item (${action.itemId})`;
      return {
        ...block,
        items: block.items.map((item) => {
          if (item.id !== action.itemId) return item;
          const next = { ...item, title: action.title.trim() };
          if (action.detail !== undefined) {
            const trimmedDetail = action.detail.trim();
            if (trimmedDetail) next.detail = trimmedDetail;
            else delete next.detail;
          }
          if (action.tag !== undefined) {
            const trimmedTag = action.tag.trim();
            if (trimmedTag) next.tag = trimmedTag;
            else delete next.tag;
          }
          return next;
        }),
      };
    });

    if (!found) {
      throw new Error(`Checklist block "${blockId}" not found`);
    }

    let userEditedFields = existing.userEditedFields;
    if (action.kind === "add" && addedItemId) {
      userEditedFields = recordUserFlagEdit(
        userEditedFields,
        EditKeys.checklistItemAdded(blockId, addedItemId),
      );
    } else if (action.kind === "remove") {
      const wasUserAdded =
        userEditedFields?.[EditKeys.checklistItemAdded(blockId, action.itemId)] !==
        undefined;
      userEditedFields = clearUserEditKeys(userEditedFields, (k) =>
        EditKeys.isChecklistItemKey(k, blockId, action.itemId),
      );
      if (!wasUserAdded) {
        userEditedFields = recordUserFlagEdit(
          userEditedFields,
          EditKeys.checklistItemRemoved(blockId, action.itemId),
        );
      }
    } else if (action.kind === "edit") {
      userEditedFields = recordUserValueEdit(
        userEditedFields,
        EditKeys.checklistItemEdit(blockId, action.itemId),
        before ?? "",
        after,
      );
    }

    const pendingEdits = this.pushEdit(existing, {
      target: PendingTargets.checklist(blockId),
      summary,
      before,
      after,
    });

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  updateMarkdownBlock(
    threadId: string,
    blockId: string,
    content: string,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let prevContent = "";
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "markdown") return block;
      found = true;
      prevContent = block.content;
      return { ...block, content };
    });

    if (!found) {
      throw new Error(`Markdown block "${blockId}" not found`);
    }

    const userEditedFields = recordUserHashEdit(
      existing.userEditedFields,
      EditKeys.markdown(blockId),
      prevContent,
      content,
    );

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: PendingTargets.markdown(blockId),
        summary: "Edited markdown content",
        before: prevContent,
        after: content,
      },
      PendingTargets.markdown(blockId),
    );

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  updateTableCell(
    threadId: string,
    blockId: string,
    rowIndex: number,
    colKey: string,
    value: string | number | boolean | null,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let prevVal: unknown;
    let prevRowsJson = "";
    let nextRowsJson = "";
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "table") return block;
      if (rowIndex < 0 || rowIndex >= block.rows.length) return block;
      found = true;
      prevVal = block.rows[rowIndex][colKey];
      prevRowsJson = JSON.stringify(block.rows);
      const rows = block.rows.map((r, i) =>
        i === rowIndex ? { ...r, [colKey]: value } : r,
      );
      nextRowsJson = JSON.stringify(rows);
      return { ...block, rows };
    });

    if (!found) {
      throw new Error(`Table cell (${rowIndex}, ${colKey}) not found in "${blockId}"`);
    }

    const userEditedFields = recordUserHashEdit(
      existing.userEditedFields,
      EditKeys.table(blockId),
      prevRowsJson,
      nextRowsJson,
    );

    const pendingEdits = this.pushEdit(existing, {
      target: PendingTargets.table(blockId),
      summary: `Edited row ${rowIndex + 1} · ${colKey}`,
      before: prevVal === null || prevVal === undefined ? "" : String(prevVal),
      after: value === null ? "" : String(value),
    });

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  editTableRows(
    threadId: string,
    blockId: string,
    action: { kind: "add" } | { kind: "remove"; rowIndex: number },
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let summary = "";
    let prevRowsJson = "";
    let nextRowsJson = "";
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "table") return block;
      found = true;
      prevRowsJson = JSON.stringify(block.rows);
      if (action.kind === "add") {
        const emptyRow: Record<string, string | number | boolean | null> = {};
        for (const col of block.columns) emptyRow[col.key] = "";
        summary = `Added row ${block.rows.length + 1}`;
        const rows = [...block.rows, emptyRow];
        nextRowsJson = JSON.stringify(rows);
        return { ...block, rows };
      }
      summary = `Removed row ${action.rowIndex + 1}`;
      const rows = block.rows.filter((_, idx) => idx !== action.rowIndex);
      nextRowsJson = JSON.stringify(rows);
      return { ...block, rows };
    });

    if (!found) {
      throw new Error(`Table block "${blockId}" not found`);
    }

    const userEditedFields = recordUserHashEdit(
      existing.userEditedFields,
      EditKeys.table(blockId),
      prevRowsJson,
      nextRowsJson,
    );

    const pendingEdits = this.pushEdit(existing, {
      target: PendingTargets.table(blockId),
      summary,
    });

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  updateLayout(
    threadId: string,
    layout: string,
    meta?: { summary?: string; before?: string; after?: string },
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const userEditedFields = recordUserHashEdit(
      existing.userEditedFields,
      EditKeys.layout,
      existing.layout ?? "",
      layout,
    );

    const pendingEdits = this.pushEdit(existing, {
      target: PendingTargets.layout,
      summary: meta?.summary ?? "Edited canvas HTML/prose",
      before: meta?.before,
      after: meta?.after,
    });

    return this.save({
      ...existing,
      layout,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  clearPendingEdits(threadId: string): ScratchpadDocument | null {
    const existing = this.get(threadId);
    if (!existing) return null;
    const hasPendingAnnotations = existing.annotations.some(
      (a) => a.pendingForAgent !== false,
    );
    if (
      (existing.pendingEdits ?? []).length === 0 &&
      !existing.userMutatedSinceAgentRead &&
      existing.lastAgentReadRevision === existing.revision &&
      !hasPendingAnnotations
    ) {
      return existing;
    }
    const annotations = hasPendingAnnotations
      ? existing.annotations.map((a) =>
          a.pendingForAgent !== false ? { ...a, pendingForAgent: false } : a,
        )
      : existing.annotations;
    return this.save({
      ...existing,
      annotations,
      pendingEdits: [],
      userMutatedSinceAgentRead: false,
      lastAgentReadRevision: existing.revision,
      updatedAt: new Date().toISOString(),
    });
  }

  updateDecision(
    threadId: string,
    blockId: string,
    patch: {
      weights?: Record<string, number>;
      selectedOptionId?: string | null;
    },
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let summary = "";
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "decision") return block;
      found = true;
      const criteria = patch.weights
        ? block.criteria.map((c) => {
            const next = patch.weights?.[c.id];
            if (typeof next !== "number" || !Number.isFinite(next)) return c;
            return { ...c, weight: Math.max(0, Math.min(10, next)) };
          })
        : block.criteria;
      const nextBlock = { ...block, criteria };
      if (patch.selectedOptionId !== undefined) {
        nextBlock.selectedOptionId = patch.selectedOptionId;
      }

      const parts: string[] = [];
      if (patch.selectedOptionId !== undefined) {
        if (patch.selectedOptionId === null) {
          parts.push("Cleared selected option");
        } else {
          const picked = block.options.find(
            (o) => o.id === patch.selectedOptionId,
          );
          parts.push(`Selected option: ${picked?.name ?? patch.selectedOptionId}`);
        }
      }
      if (patch.weights) {
        const wStr = criteria.map((c) => `${c.label}=${c.weight}`).join(", ");
        parts.push(`Updated weights (${wStr})`);
      }
      summary = parts.join("; ") || "Updated decision";
      return nextBlock;
    });

    if (!found) {
      throw new Error(`Decision block "${blockId}" not found`);
    }

    const userEditedFields = patch.weights
      ? recordUserFlagEdit(
          existing.userEditedFields,
          EditKeys.decisionWeights(blockId),
        )
      : existing.userEditedFields;

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: `decision (${blockId})`,
        summary,
      },
      `decision (${blockId})`,
    );

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  updateChoice(
    threadId: string,
    blockId: string,
    questionId: string,
    patch: ChoiceUpdatePatch,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let foundBlock = false;
    let foundQuestion = false;
    let summary = "";

    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "choices") return block;
      foundBlock = true;

      const questions = block.questions.map((q) => {
        if (q.id !== questionId) return q;
        foundQuestion = true;
        const nextQuestion = applyChoicePatch(q, patch);
        const picks = formatChoicePicks(nextQuestion);
        summary =
          picks.length > 0
            ? `Picked ${picks.map((p) => `"${p}"`).join(", ")} for "${q.question}"`
            : `Cleared selection for "${q.question}"`;
        return nextQuestion;
      });

      return { ...block, questions };
    });

    if (!foundBlock) {
      throw new Error(`Choices block "${blockId}" not found`);
    }
    if (!foundQuestion) {
      throw new Error(
        `Choice question "${questionId}" not found in block "${blockId}"`,
      );
    }

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: `choices (${blockId})`,
        summary,
      },
      `choice:${blockId}:${questionId}`,
    );

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  updateInputs(
    threadId: string,
    blockId: string,
    patch: Record<string, InputValue>,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let summary = "";
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "inputs") return block;
      found = true;
      const merged = { ...(block.values ?? {}), ...patch };
      const labelById = new Map(block.fields.map((f) => [f.id, f.label]));
      const parts = Object.entries(merged).map(
        ([k, v]) => `${labelById.get(k) ?? k}=${String(v)}`,
      );
      summary = `Updated inputs: ${parts.join(", ").slice(0, 320)}`;
      return { ...block, values: merged };
    });

    if (!found) {
      throw new Error(`Inputs block "${blockId}" not found`);
    }

    const userEditedFields = recordUserFlagEdit(
      existing.userEditedFields,
      EditKeys.inputs(blockId),
    );

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: `inputs (${blockId})`,
        summary,
      },
      `inputs (${blockId})`,
    );

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  moveBoardCard(
    threadId: string,
    blockId: string,
    cardId: string,
    targetColumnId: string,
    targetIndex?: number,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let summary = "";
    let prevColsJson = "";
    let nextColsJson = "";
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "board") return block;
      prevColsJson = JSON.stringify(block.columns);
      let movingCard: (typeof block.columns)[number]["cards"][number] | null =
        null;
      let fromColTitle = "";
      const stripped = block.columns.map((col) => {
        const idx = col.cards.findIndex((c) => c.id === cardId);
        if (idx >= 0) {
          movingCard = col.cards[idx];
          fromColTitle = col.title;
          return { ...col, cards: col.cards.filter((c) => c.id !== cardId) };
        }
        return col;
      });
      if (!movingCard) return block;
      const card = movingCard as (typeof block.columns)[number]["cards"][number];
      const nextCols = stripped.map((col) => {
        if (col.id !== targetColumnId) return col;
        found = true;
        const cards = [...col.cards];
        const insertAt =
          targetIndex !== undefined
            ? Math.max(0, Math.min(cards.length, targetIndex))
            : cards.length;
        cards.splice(insertAt, 0, card);
        summary =
          fromColTitle === col.title
            ? `Reordered "${card.title}" in ${col.title}`
            : `Moved "${card.title}": ${fromColTitle} → ${col.title}`;
        return { ...col, cards };
      });
      nextColsJson = JSON.stringify(nextCols);
      return { ...block, columns: nextCols };
    });

    if (!found) {
      throw new Error(`Board card "${cardId}" or column "${targetColumnId}" not found`);
    }

    const userEditedFields = recordUserHashEdit(
      existing.userEditedFields,
      EditKeys.board(blockId),
      prevColsJson,
      nextColsJson,
    );

    const pendingEdits = this.pushEdit(existing, {
      target: PendingTargets.board(blockId),
      summary,
    });

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  updateAcceptanceStatus(
    threadId: string,
    blockId: string,
    itemId: string,
    status: AcceptanceStatus,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let criterion = "";
    let prevStatus: AcceptanceStatus = "pending";
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "acceptance") return block;
      return {
        ...block,
        items: block.items.map((item) => {
          if (item.id !== itemId) return item;
          found = true;
          criterion = item.criterion;
          prevStatus = item.status;
          return { ...item, status };
        }),
      };
    });

    if (!found) {
      throw new Error(`Acceptance item "${itemId}" not found in "${blockId}"`);
    }

    const userEditedFields = recordUserValueEdit(
      existing.userEditedFields,
      EditKeys.acceptanceItemStatus(blockId, itemId),
      prevStatus,
      status,
    );

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: `acceptance (${blockId})`,
        summary: `"${criterion.slice(0, 80)}" (${itemId})`,
        before: prevStatus,
        after: status,
      },
      `acceptance (${blockId})::${itemId}`,
    );

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  selectVariant(
    threadId: string,
    blockId: string,
    selectedId: string | null,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let label = "";
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "variants") return block;
      found = true;
      if (selectedId) {
        label =
          block.options.find((o) => o.id === selectedId)?.label ?? selectedId;
      }
      return { ...block, selectedId };
    });

    if (!found) {
      throw new Error(`Variants block "${blockId}" not found`);
    }

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: `variants (${blockId})`,
        summary: selectedId
          ? `Selected variant: ${label}`
          : "Cleared variant selection",
      },
      `variants (${blockId})`,
    );

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  // --- Surgical Slideshow Slide API ---

  addSlide(
    threadId: string,
    blockId: string,
    slideInput: SlideshowSlide,
    opts?: { afterSlideId?: string; position?: "start" | "end" },
    byAgent = true,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const slide = SlideshowSlideSchema.parse(slideInput);
    let found = false;
    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "slideshow") return block;
      found = true;
      if (block.slides.some((s) => s.id === slide.id)) {
        throw new Error(
          `Slide "${slide.id}" already exists in slideshow "${blockId}"`,
        );
      }
      if (block.slides.length >= 50) {
        throw new Error(`Slideshow "${blockId}" already has the maximum of 50 slides`);
      }
      const nextSlides = [...block.slides];
      if (opts?.afterSlideId) {
        const afterIdx = nextSlides.findIndex((s) => s.id === opts.afterSlideId);
        if (afterIdx >= 0) {
          nextSlides.splice(afterIdx + 1, 0, slide);
        } else {
          nextSlides.push(slide);
        }
      } else if (opts?.position === "start") {
        nextSlides.unshift(slide);
      } else {
        nextSlides.push(slide);
      }
      return { ...block, slides: nextSlides };
    });

    if (!found) {
      throw new Error(`Slideshow block "${blockId}" not found`);
    }

    const pendingEdits = byAgent
      ? existing.pendingEdits ?? []
      : this.pushEdit(existing, {
          target: `slideshow (${blockId})`,
          summary: `Added slide "${slide.title}" (${slide.id})`,
        });

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      revision,
      updatedAt: new Date().toISOString(),
      lastAgentReadRevision: byAgent ? revision : existing.lastAgentReadRevision,
      userMutatedSinceAgentRead: byAgent
        ? existing.userMutatedSinceAgentRead
        : true,
    });
  }

  updateSlide(
    threadId: string,
    blockId: string,
    slideId: string,
    patch: {
      title?: string;
      subtitle?: string | null;
      note?: string | null;
      blocks?: SlideshowSlide["blocks"];
    },
    byAgent = true,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let foundBlock = false;
    let foundSlide = false;
    let slideTitle = slideId;
    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "slideshow") return block;
      foundBlock = true;
      const nextSlides = block.slides.map((slide) => {
        if (slide.id !== slideId) return slide;
        foundSlide = true;
        const candidate: SlideshowSlide = {
          ...slide,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.blocks !== undefined ? { blocks: patch.blocks } : {}),
        };
        if (patch.subtitle === null) delete candidate.subtitle;
        else if (patch.subtitle !== undefined) candidate.subtitle = patch.subtitle;
        if (patch.note === null) delete candidate.note;
        else if (patch.note !== undefined) candidate.note = patch.note;
        const validated = SlideshowSlideSchema.parse(candidate);
        slideTitle = validated.title;
        return validated;
      });
      return { ...block, slides: nextSlides };
    });

    if (!foundBlock) {
      throw new Error(`Slideshow block "${blockId}" not found`);
    }
    if (!foundSlide) {
      throw new Error(`Slide "${slideId}" not found in slideshow "${blockId}"`);
    }

    const pendingEdits = byAgent
      ? existing.pendingEdits ?? []
      : this.pushEdit(
          existing,
          {
            target: `slideshow (${blockId})`,
            summary: `Updated slide "${slideTitle}" (${slideId})`,
          },
          `slide-update:${blockId}:${slideId}`,
        );

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      revision,
      updatedAt: new Date().toISOString(),
      lastAgentReadRevision: byAgent ? revision : existing.lastAgentReadRevision,
      userMutatedSinceAgentRead: byAgent
        ? existing.userMutatedSinceAgentRead
        : true,
    });
  }

  removeSlide(
    threadId: string,
    blockId: string,
    slideId: string,
    byAgent = true,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let foundBlock = false;
    let foundSlide = false;
    let removedTitle = slideId;
    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "slideshow") return block;
      foundBlock = true;
      const target = block.slides.find((s) => s.id === slideId);
      if (!target) return block;
      foundSlide = true;
      removedTitle = target.title;
      if (block.slides.length <= 1) {
        throw new Error(
          `Cannot remove the last slide from slideshow "${blockId}" (remove the block instead)`,
        );
      }
      return {
        ...block,
        slides: block.slides.filter((s) => s.id !== slideId),
      };
    });

    if (!foundBlock) {
      throw new Error(`Slideshow block "${blockId}" not found`);
    }
    if (!foundSlide) {
      throw new Error(`Slide "${slideId}" not found in slideshow "${blockId}"`);
    }

    const pendingEdits = byAgent
      ? existing.pendingEdits ?? []
      : this.pushEdit(existing, {
          target: `slideshow (${blockId})`,
          summary: `Removed slide "${removedTitle}" (${slideId})`,
        });

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      revision,
      updatedAt: new Date().toISOString(),
      lastAgentReadRevision: byAgent ? revision : existing.lastAgentReadRevision,
      userMutatedSinceAgentRead: byAgent
        ? existing.userMutatedSinceAgentRead
        : true,
    });
  }

  reorderSlides(
    threadId: string,
    blockId: string,
    slideIds: string[],
    byAgent = true,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "slideshow") return block;
      found = true;
      const byId = new Map(block.slides.map((s) => [s.id, s]));
      const ordered: SlideshowSlide[] = [];
      const seen = new Set<string>();
      for (const id of slideIds) {
        const slide = byId.get(id);
        if (slide && !seen.has(id)) {
          ordered.push(slide);
          seen.add(id);
        }
      }
      for (const slide of block.slides) {
        if (!seen.has(slide.id)) ordered.push(slide);
      }
      return { ...block, slides: ordered };
    });

    if (!found) {
      throw new Error(`Slideshow block "${blockId}" not found`);
    }

    const pendingEdits = byAgent
      ? existing.pendingEdits ?? []
      : this.pushEdit(
          existing,
          {
            target: `slideshow (${blockId})`,
            summary: "Reordered slides",
          },
          `slides-reorder:${blockId}`,
        );

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      revision,
      updatedAt: new Date().toISOString(),
      lastAgentReadRevision: byAgent ? revision : existing.lastAgentReadRevision,
      userMutatedSinceAgentRead: byAgent
        ? existing.userMutatedSinceAgentRead
        : true,
    });
  }

  // --- First-class canonical Tasks API ---

  listTasks(
    threadId: string,
    filter?: {
      status?: ChecklistStatus[];
      tag?: string;
      priority?: TaskPriority;
      search?: string;
    },
  ): ScratchpadTask[] {
    const doc = this.get(threadId);
    const tasks = doc?.tasks ?? [];
    if (!filter) return tasks;
    const q = filter.search?.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filter.status && filter.status.length > 0 && !filter.status.includes(t.status)) {
        return false;
      }
      if (filter.tag && t.tag !== filter.tag) return false;
      if (filter.priority && t.priority !== filter.priority) return false;
      if (q) {
        const hay = `${t.id} ${t.title} ${t.detail ?? ""} ${t.tag ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  addTask(
    threadId: string,
    input: {
      id?: string;
      title: string;
      detail?: string;
      status?: ChecklistStatus;
      column?: string;
      tag?: string;
      tone?: Tone;
      dueAt?: string;
      files?: string[];
      priority?: TaskPriority;
    },
    byAgent = false,
  ): { doc: ScratchpadDocument; task: ScratchpadTask } {
    const existing = this.get(threadId);
    const now = new Date().toISOString();
    const task: ScratchpadTask = {
      id: input.id?.trim() || `task_${randomUUID().slice(0, 6)}`,
      title: input.title.trim(),
      status: input.status ?? "todo",
      ...(input.detail?.trim() ? { detail: input.detail.trim() } : {}),
      ...(input.column?.trim() ? { column: input.column.trim() } : {}),
      ...(input.tag?.trim() ? { tag: input.tag.trim() } : {}),
      ...(input.tone ? { tone: input.tone } : {}),
      ...(input.dueAt?.trim() ? { dueAt: input.dueAt.trim() } : {}),
      ...(input.files && input.files.length > 0 ? { files: input.files } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
    };

    const baseDoc: ScratchpadDocument = existing ?? {
      threadId,
      title: "Scratchpad",
      tasks: [],
      blocks: [
        {
          id: "tasks",
          type: "checklist",
          title: "Tasks",
          source: "tasks",
          items: [],
        },
      ],
      annotations: [],
      pendingEdits: [],
      revision: 0,
      updatedAt: now,
      lastAgentReadRevision: 0,
      userMutatedSinceAgentRead: false,
    };

    const tasks = [...(baseDoc.tasks ?? []), task];
    let userEditedFields = clearUserEditKeys(
      baseDoc.userEditedFields,
      (k) => k === EditKeys.taskRemoved(task.id),
    );
    if (!byAgent) {
      userEditedFields = recordUserFlagEdit(
        userEditedFields,
        EditKeys.taskAdded(task.id),
      );
    }
    const pendingEdits = byAgent
      ? baseDoc.pendingEdits ?? []
      : this.pushEdit(baseDoc, {
          target: "tasks",
          summary: `Added task: "${task.title}"`,
          after: task.title,
        });

    const revision = baseDoc.revision + 1;
    const saved = this.save({
      ...baseDoc,
      tasks,
      pendingEdits,
      ...(userEditedFields !== undefined ? { userEditedFields } : {}),
      revision,
      updatedAt: now,
      ...(byAgent
        ? { lastAgentReadRevision: revision }
        : { userMutatedSinceAgentRead: true }),
    });
    return { doc: saved, task };
  }

  updateTask(
    threadId: string,
    taskId: string,
    patch: {
      title?: string;
      detail?: string | null;
      status?: ChecklistStatus;
      column?: string | null;
      tag?: string | null;
      tone?: Tone | null;
      dueAt?: string | null;
      files?: string[];
      priority?: TaskPriority | null;
    },
    byAgent = false,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let summary = "";
    let before: string | undefined;
    let after: string | undefined;
    let coalesceKey = `tasks::${taskId}`;
    let userEditedFields = existing.userEditedFields;

    const tasks = (existing.tasks ?? []).map((task) => {
      if (task.id !== taskId) return task;
      found = true;
      const next: ScratchpadTask = { ...task };
      const parts: string[] = [];
      let titleChange: { before: string; after: string } | undefined;
      let statusChange: { before: ChecklistStatus; after: ChecklistStatus } | undefined;
      let otherFieldChanged = false;

      if (patch.title !== undefined && patch.title.trim() !== task.title) {
        const nextTitle = patch.title.trim();
        titleChange = { before: task.title, after: nextTitle };
        next.title = nextTitle;
        parts.push(`renamed "${task.title}" → "${nextTitle}"`);
      }
      if (patch.status !== undefined && patch.status !== task.status) {
        statusChange = { before: task.status, after: patch.status };
        parts.push(`status ${task.status} → ${patch.status}`);
        next.status = patch.status;
      }
      if (patch.column !== undefined) {
        otherFieldChanged = true;
        if (patch.column === null || !patch.column.trim()) delete next.column;
        else {
          next.column = patch.column.trim();
          parts.push(`column → ${next.column}`);
        }
      }
      if (patch.detail !== undefined) {
        otherFieldChanged = true;
        if (patch.detail === null || !patch.detail.trim()) delete next.detail;
        else next.detail = patch.detail.trim();
      }
      if (patch.tag !== undefined) {
        otherFieldChanged = true;
        if (patch.tag === null || !patch.tag.trim()) delete next.tag;
        else next.tag = patch.tag.trim();
      }
      if (patch.tone !== undefined) {
        otherFieldChanged = true;
        if (patch.tone === null) delete next.tone;
        else next.tone = patch.tone;
      }
      if (patch.dueAt !== undefined) {
        otherFieldChanged = true;
        if (patch.dueAt === null || !patch.dueAt.trim()) delete next.dueAt;
        else next.dueAt = patch.dueAt.trim();
      }
      if (patch.files !== undefined) {
        otherFieldChanged = true;
        if (patch.files.length === 0) delete next.files;
        else next.files = patch.files;
      }
      if (patch.priority !== undefined) {
        otherFieldChanged = true;
        if (patch.priority === null) delete next.priority;
        else next.priority = patch.priority;
      }

      if (byAgent) {
        userEditedFields = clearUserEditKeys(userEditedFields, (k) => {
          if (patch.status !== undefined && k === EditKeys.taskStatus(taskId)) {
            return true;
          }
          if (patch.title !== undefined && k === EditKeys.taskTitle(taskId)) {
            return true;
          }
          if (otherFieldChanged && k === EditKeys.taskEdit(taskId)) {
            return true;
          }
          return false;
        });
      } else {
        if (statusChange) {
          userEditedFields = recordUserValueEdit(
            userEditedFields,
            EditKeys.taskStatus(taskId),
            statusChange.before,
            statusChange.after,
          );
        }
        if (titleChange) {
          userEditedFields = recordUserValueEdit(
            userEditedFields,
            EditKeys.taskTitle(taskId),
            titleChange.before,
            titleChange.after,
          );
        }
        if (otherFieldChanged) {
          userEditedFields = recordUserFlagEdit(
            userEditedFields,
            EditKeys.taskEdit(taskId),
          );
        }
      }

      if (parts.length === 1 && statusChange) {
        before = statusChange.before;
        after = statusChange.after;
        coalesceKey = EditKeys.taskStatus(taskId);
        summary = `"${next.title}" (${taskId}): status`;
      } else if (parts.length === 1 && titleChange) {
        before = titleChange.before;
        after = titleChange.after;
        coalesceKey = EditKeys.taskTitle(taskId);
        summary = `Renamed (${taskId})`;
      } else {
        summary =
          parts.length > 0
            ? `"${next.title}" (${taskId}): ${parts.join(", ")}`
            : `Updated "${next.title}" (${taskId})`;
      }
      return next;
    });

    if (!found) {
      throw new Error(`Task "${taskId}" not found`);
    }

    const pendingEdits = byAgent
      ? existing.pendingEdits ?? []
      : this.pushEdit(
          existing,
          { target: "tasks", summary, before, after },
          coalesceKey,
        );

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      tasks,
      pendingEdits,
      userEditedFields,
      revision,
      updatedAt: new Date().toISOString(),
      ...(byAgent
        ? { lastAgentReadRevision: revision }
        : { userMutatedSinceAgentRead: true }),
    });
  }

  removeTask(
    threadId: string,
    taskId: string,
    byAgent = false,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const target = (existing.tasks ?? []).find((t) => t.id === taskId);
    if (!target) throw new Error(`Task "${taskId}" not found`);

    const tasks = (existing.tasks ?? []).filter((t) => t.id !== taskId);
    const wasUserAdded =
      existing.userEditedFields?.[EditKeys.taskAdded(taskId)] !== undefined;
    let userEditedFields = clearUserEditKeys(existing.userEditedFields, (k) =>
      EditKeys.isTaskKey(k, taskId),
    );
    if (!byAgent && !wasUserAdded) {
      userEditedFields = recordUserFlagEdit(
        userEditedFields,
        EditKeys.taskRemoved(taskId),
      );
    }
    const pendingEdits = byAgent
      ? existing.pendingEdits ?? []
      : this.pushEdit(existing, {
          target: "tasks",
          summary: `Removed task: "${target.title}"`,
          before: target.title,
        });

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      tasks,
      pendingEdits,
      userEditedFields,
      revision,
      updatedAt: new Date().toISOString(),
      ...(byAgent
        ? { lastAgentReadRevision: revision }
        : { userMutatedSinceAgentRead: true }),
    });
  }

  reorderTasks(
    threadId: string,
    taskIds: string[],
    byAgent = false,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const byId = new Map((existing.tasks ?? []).map((t) => [t.id, t]));
    const nextTasks: ScratchpadTask[] = [];
    for (const id of taskIds) {
      const t = byId.get(id);
      if (t) nextTasks.push(t);
    }
    for (const t of existing.tasks ?? []) {
      if (!taskIds.includes(t.id)) nextTasks.push(t);
    }

    const pendingEdits = byAgent
      ? existing.pendingEdits ?? []
      : this.pushEdit(
          existing,
          { target: "tasks", summary: "Reordered tasks" },
          "tasks::reorder",
        );

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      tasks: nextTasks,
      pendingEdits,
      revision,
      updatedAt: new Date().toISOString(),
      ...(byAgent
        ? { lastAgentReadRevision: revision }
        : { userMutatedSinceAgentRead: true }),
    });
  }

  updateHtmlState(
    threadId: string,
    blockId: string,
    state: Record<string, unknown>,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const safeState: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(state)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      safeState[k] = v;
    }

    let found = false;
    let mergedState: Record<string, unknown> = {};
    const blocks = mapAllBlocks(existing.blocks, (block) => {
      if (block.id !== blockId || block.type !== "html") return block;
      found = true;
      mergedState = { ...(block.state ?? {}), ...safeState };
      return {
        ...block,
        state: mergedState,
      };
    });

    if (!found) {
      throw new Error(`HTML block "${blockId}" not found`);
    }

    const userEditedFields = recordUserFlagEdit(
      existing.userEditedFields,
      EditKeys.html(blockId),
    );

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: `html (${blockId})`,
        summary: `Updated widget state: ${JSON.stringify(mergedState).slice(0, 300)}`,
      },
      `html (${blockId})`,
    );

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
      userEditedFields,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  addAnnotation(
    threadId: string,
    input: {
      blockId: string;
      anchor?: AnnotationAnchor;
      body: string;
      images?: string[];
      author?: "user" | "agent";
    },
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const author = input.author ?? "user";
    const nextRevision = existing.revision + 1;
    const annotation: ScratchpadAnnotation = {
      id: `note_${randomUUID().slice(0, 8)}`,
      blockId: input.blockId,
      anchor: input.anchor,
      body: input.body.trim(),
      ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
      author,
      resolved: false,
      replies: [],
      createdAt: new Date().toISOString(),
      pendingForAgent: author === "user",
    };

    return this.save({
      ...existing,
      annotations: [...existing.annotations, annotation],
      revision: nextRevision,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead:
        author === "agent" ? existing.userMutatedSinceAgentRead : true,
    });
  }

  updateAnnotation(
    threadId: string,
    annotationId: string,
    input: {
      body?: string;
      images?: string[];
    },
    byAgent = false,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const trimmedBody =
      input.body !== undefined ? input.body.trim() : undefined;
    if (trimmedBody !== undefined && !trimmedBody) {
      throw new Error("Annotation body cannot be empty");
    }

    const now = new Date().toISOString();
    const nextRevision = existing.revision + 1;
    let found = false;
    const annotations = existing.annotations.map((a) => {
      if (a.id !== annotationId) return a;
      found = true;
      const next: ScratchpadAnnotation = {
        ...a,
        ...(trimmedBody !== undefined ? { body: trimmedBody } : {}),
        updatedAt: now,
        ...(!byAgent ? { pendingForAgent: true } : {}),
      };
      if (input.images !== undefined) {
        if (input.images.length > 0) {
          next.images = input.images;
        } else {
          delete next.images;
        }
      }
      return next;
    });

    if (!found) {
      throw new Error(`Annotation "${annotationId}" not found`);
    }

    return this.save({
      ...existing,
      annotations,
      revision: nextRevision,
      updatedAt: now,
      userMutatedSinceAgentRead: byAgent
        ? existing.userMutatedSinceAgentRead
        : true,
    });
  }

  updateAnnotationReply(
    threadId: string,
    annotationId: string,
    replyId: string,
    input: {
      body?: string;
      images?: string[];
    },
    byAgent = false,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const trimmedBody =
      input.body !== undefined ? input.body.trim() : undefined;
    if (trimmedBody !== undefined && !trimmedBody) {
      throw new Error("Reply body cannot be empty");
    }

    const now = new Date().toISOString();
    const nextRevision = existing.revision + 1;
    let foundNote = false;
    let foundReply = false;
    const annotations = existing.annotations.map((a) => {
      if (a.id !== annotationId) return a;
      foundNote = true;
      const replies = (a.replies ?? []).map((r) => {
        if (r.id !== replyId) return r;
        foundReply = true;
        const next = {
          ...r,
          ...(trimmedBody !== undefined ? { body: trimmedBody } : {}),
          updatedAt: now,
        };
        if (input.images !== undefined) {
          if (input.images.length > 0) {
            next.images = input.images;
          } else {
            delete next.images;
          }
        }
        return next;
      });
      return {
        ...a,
        replies,
        ...(!byAgent ? { pendingForAgent: true } : {}),
      };
    });

    if (!foundNote) {
      throw new Error(`Annotation "${annotationId}" not found`);
    }
    if (!foundReply) {
      throw new Error(`Reply "${replyId}" not found`);
    }

    return this.save({
      ...existing,
      annotations,
      revision: nextRevision,
      updatedAt: now,
      userMutatedSinceAgentRead: byAgent
        ? existing.userMutatedSinceAgentRead
        : true,
    });
  }

  replyToAnnotation(
    threadId: string,
    annotationId: string,
    input: {
      body: string;
      author?: "user" | "agent";
      images?: string[];
    },
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const author = input.author ?? "user";
    const nextRevision = existing.revision + 1;
    let found = false;
    const annotations = existing.annotations.map((a) => {
      if (a.id !== annotationId) return a;
      found = true;
      const reply = {
        id: `rep_${randomUUID().slice(0, 8)}`,
        author,
        body: input.body.trim(),
        ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
        createdAt: new Date().toISOString(),
      };
      return {
        ...a,
        // Replying as user to a resolved thread reopens it (Google Docs behavior)
        resolved: author === "user" ? false : a.resolved,
        replies: [...(a.replies ?? []), reply],
        pendingForAgent: author === "user",
      };
    });

    if (!found) {
      throw new Error(`Annotation "${annotationId}" not found`);
    }

    return this.save({
      ...existing,
      annotations,
      revision: nextRevision,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead:
        author === "agent" ? existing.userMutatedSinceAgentRead : true,
    });
  }

  resolveAnnotation(
    threadId: string,
    annotationId: string,
    resolved: boolean,
    byAgent = false,
    replyBody?: string,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    const annotations = existing.annotations.map((a) => {
      if (a.id !== annotationId) return a;
      found = true;
      const nextReplies =
        replyBody && replyBody.trim()
          ? [
              ...(a.replies ?? []),
              {
                id: `rep_${randomUUID().slice(0, 8)}`,
                author: (byAgent ? "agent" : "user") as "user" | "agent",
                body: replyBody.trim(),
                createdAt: new Date().toISOString(),
              },
            ]
          : a.replies ?? [];
      return { ...a, resolved, replies: nextReplies };
    });

    if (!found) {
      throw new Error(`Annotation "${annotationId}" not found`);
    }

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      annotations,
      revision,
      updatedAt: new Date().toISOString(),
      ...(byAgent ? { lastAgentReadRevision: revision } : {}),
    });
  }

  deleteAnnotation(threadId: string, annotationId: string): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    const annotations = existing.annotations.filter((a) => a.id !== annotationId);
    return this.save({
      ...existing,
      annotations,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
    });
  }

  markAgentRead(threadId: string): ScratchpadDocument | null {
    const existing = this.get(threadId);
    if (!existing) return null;
    const hasPendingAnnotations = existing.annotations.some(
      (a) => a.pendingForAgent !== false,
    );
    if (
      existing.lastAgentReadRevision === existing.revision &&
      !existing.userMutatedSinceAgentRead &&
      (existing.pendingEdits ?? []).length === 0 &&
      !hasPendingAnnotations
    ) {
      return existing;
    }
    const annotations = hasPendingAnnotations
      ? existing.annotations.map((a) =>
          a.pendingForAgent !== false ? { ...a, pendingForAgent: false } : a,
        )
      : existing.annotations;
    return this.save({
      ...existing,
      annotations,
      pendingEdits: [],
      lastAgentReadRevision: existing.revision,
      userMutatedSinceAgentRead: false,
      updatedAt: new Date().toISOString(),
    });
  }

  getAmbientHint(
    threadId: string,
    options?: {
      proactive?: boolean;
      pageSplitThreshold?: PageSplitThreshold;
    },
  ): string | null {
    const lines: string[] = [];

    if (options?.proactive) {
      const splitRule =
        options.pageSplitThreshold === "compact"
          ? "Split into sub-tabs (`pages`) early — once the canvas has >3 blocks, ~1.5 screens of content, or mixes distinct artifacts (e.g. notes + UI mockup)."
          : options.pageSplitThreshold === "long"
            ? "Keep content on one scrollable canvas until it exceeds ~8+ blocks / ~4 screens, then split into sub-tabs (`pages`) by topic or artifact."
            : "Once the canvas grows beyond ~5–6 blocks (~2–3 screens of scrolling) or mixes distinct artifacts (e.g. a plan/decisions + a UI mockup), organize it into sub-tabs using `pages` (or `pageId` on `scratchpad_upsert_block`).";

      lines.push(
        [
          `# Scratchpad: persistent side-panel workspace`,
          `Use Scratchpad when an artifact outgrows a chat message OR needs to stay visible and evolve across turns — interactive UI mockups (\`html\`, \`fullBleed: true\` on its own sub-tab), architecture diagrams, running task lists/boards, living specs or decision matrices, multi-file code tours, large comparisons, or anything the user will annotate, edit in place, or export.`,
          `- **Boundary with inline chat UI**: prefer normal chat replies or inline UI cards for quick, point-in-time answers that fit comfortably in chat (test runs, build logs, single charts, quick one-off decisions). Use Scratchpad once something is too wide/complex for chat, replaces a sidebar browser preview, or will be iterated on over multiple turns. Never duplicate the same artifact in both.`,
          `- **Match the canvas shape to the task**: (1) *Focused working note* — 1–2 blocks for co-editing a draft or single diagram (don't invent tabs or KPIs); (2) *Living tracker / war-room* — keep Overview strictly to current state + active decisions, collapsing or removing settled deep-dives; (3) *Synthesis / architecture canvas* — start with a tight 1-page frame and branch into tabs as topics grow, rather than dumping 5 tabs and 10 open questions on rev 1.`,
          `- **Treat Scratchpad as current state, not an append-only log**: always set a 1-line \`subtitle\` stating the current goal or status. When a decision lands or work finishes, reconcile dependent blocks in the same turn and either remove or collapse (\`collapsed: true\`, supported on any block) superseded deep-dives so resolved history doesn't compete with active work.`,
          `- **Show, don't write walls of text**: fit the typed block to the data — KPIs/counts: \`metrics\`; flows/systems: \`diagram\` (Mermaid — default to \`flowchart TD\` for >4 nodes or multi-stage pipelines, only use \`LR\` for <=4 short nodes, and wrap long labels with \`<br/>\`); work items/plans: canonical \`tasks[]\` projected into \`checklist\`/\`board\`/\`timeline\` (don't render two projections of the same \`tasks[]\` on the same tab); open decisions or clear choices with options (yes/no, A/B/C, "Needs you" lists): \`choices\` (interactive single/multi-select cards + optional custom "Other" text — **never** put decisions with options into \`checklist\`, \`markdown\`, or \`table\`); weighted multi-criteria tradeoff matrices (sliders + numeric scores): \`decision\`; visual/content design options: \`variants\`; structured comparisons: \`table\`; trends: \`chart\`; verification: \`acceptance\`; multi-file review: \`code_tour\`; guided tours, reviews, or presentation decks: \`slideshow\` (slides with \`title\`, optional \`note\`, and embedded \`blocks[]\`); before/after shots: \`compare\`; interactive mockups: \`html\`. Keep \`markdown\` blocks short (1–4 lines or tight callouts); keep each decision next to its evidence and avoid scattering \`choices\` across 3+ tabs. Use \`layout\` for grid arrangement, not for hiding substantive prose outside addressable blocks. Give a 1–2 sentence verdict in chat without restating the canvas.`,
          `- **Update incrementally**: use \`scratchpad_upsert_block\` and \`scratchpad_task_update\` in place instead of rewriting the whole canvas.`,
          `- **Annotations**: when the user leaves comments or questions on Scratchpad, reply in-thread with \`scratchpad_reply\` (set \`resolve: true\` once addressed) or \`scratchpad_resolve_annotation\`, rather than answering only in chat.`,
          `- **Sub-tabs**: ${splitRule}`,
        ].join("\n"),
      );
    }

    const doc = this.get(threadId);
    if (doc) {
      const notice = formatPendingUserUpdatesNotice(doc);
      if (notice) {
        lines.push(notice);
      }
    }

    return lines.length > 0 ? lines.join("\n\n") : null;
  }
}
