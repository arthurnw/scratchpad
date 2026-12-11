import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import {
  ScratchpadDocumentSchema,
  type AcceptanceStatus,
  type AnnotationAnchor,
  type ChecklistStatus,
  type InputValue,
  type PageSplitThreshold,
  type ScratchpadAnnotation,
  type ScratchpadBlock,
  type ScratchpadDocument,
  type ScratchpadPage,
  type ScratchpadPendingEdit,
  type ScratchpadRevisionSummary,
  type ScratchpadTask,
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
];

const MAX_REVISIONS_PER_THREAD = 25;

export interface PersonalNotesRecord {
  html: string;
  updatedAt: string | null;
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

export class ScratchpadStore {
  private readonly db: Database.Database;
  constructor(db: Database.Database) {
    this.db = db;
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

  listSessions(): Array<{
    id: string;
    title: string;
    blockCount: number;
    taskCount: number;
    openNoteCount: number;
    revision: number;
    updatedAt: string;
  }> {
    const rows = this.db
      .prepare(
        "SELECT thread_id, doc_json, updated_at FROM scratchpad_docs ORDER BY updated_at DESC",
      )
      .all() as Array<{ thread_id: string; doc_json: string; updated_at: string }>;
    const out: Array<{
      id: string;
      title: string;
      blockCount: number;
      taskCount: number;
      openNoteCount: number;
      revision: number;
      updatedAt: string;
    }> = [];
    for (const row of rows) {
      try {
        const parsed = ScratchpadDocumentSchema.safeParse(JSON.parse(row.doc_json));
        if (!parsed.success) continue;
        const d = parsed.data;
        out.push({
          id: d.threadId,
          title: d.title,
          blockCount: d.blocks.length,
          taskCount: d.tasks.length,
          openNoteCount: d.annotations.filter((a) => !a.resolved).length,
          revision: d.revision,
          updatedAt: d.updatedAt,
        });
      } catch {
        // skip corrupt rows
      }
    }
    return out;
  }

  private save(doc: ScratchpadDocument): ScratchpadDocument {
    const validated = ScratchpadDocumentSchema.parse(doc);
    // Strip explicit undefined properties so BB's strict JSON RPC validator never rejects the return value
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

    const nextLayout =
      input.layout === null
        ? undefined
        : input.layout !== undefined
          ? input.layout
          : existing?.layout;

    const nextPages =
      input.pages === null
        ? undefined
        : input.pages !== undefined
          ? input.pages
          : existing?.pages;

    return this.save({
      threadId,
      title: input.title ?? existing?.title ?? "Scratchpad",
      subtitle:
        input.subtitle !== undefined ? input.subtitle : existing?.subtitle,
      ...(nextLayout !== undefined ? { layout: nextLayout } : {}),
      ...(nextPages !== undefined ? { pages: nextPages } : {}),
      tasks: input.tasks !== undefined ? input.tasks : existing?.tasks ?? [],
      blocks: input.blocks,
      annotations,
      pendingEdits: [],
      revision,
      updatedAt: now,
      lastAgentReadRevision: revision,
      userMutatedSinceAgentRead: false,
    });
  }

  upsertBlock(threadId: string, input: UpsertBlockInput): ScratchpadDocument {
    const existing = this.get(threadId);
    const now = new Date().toISOString();
    const blocks = existing ? [...existing.blocks] : [];
    const idx = blocks.findIndex((b) => b.id === input.block.id);

    if (idx >= 0) {
      blocks[idx] = input.block;
    } else if (input.afterBlockId) {
      const afterIdx = blocks.findIndex((b) => b.id === input.afterBlockId);
      if (afterIdx >= 0) {
        blocks.splice(afterIdx + 1, 0, input.block);
      } else {
        blocks.push(input.block);
      }
    } else if (input.position === "start") {
      blocks.unshift(input.block);
    } else {
      blocks.push(input.block);
    }

    let pages = existing?.pages ? existing.pages.map((p) => ({ ...p, blockIds: [...p.blockIds] })) : undefined;
    if (input.pageId) {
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
        targetPage.blockIds.push(input.block.id);
      }
    }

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
      pendingEdits: existing?.pendingEdits ?? [],
      revision,
      updatedAt: now,
      lastAgentReadRevision: revision,
      userMutatedSinceAgentRead: false,
    });
  }

  removeBlock(threadId: string, blockId: string): ScratchpadDocument | null {
    const existing = this.get(threadId);
    if (!existing) return null;
    const blocks = existing.blocks.filter((b) => b.id !== blockId);
    const pages = existing.pages
      ?.map((p) => ({
        ...p,
        blockIds: p.blockIds.filter((id) => id !== blockId),
      }))
      .filter((p) => p.blockIds.length > 0 || (p.layout && p.layout.trim().length > 0));
    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      ...(pages !== undefined ? { pages } : {}),
      blocks,
      revision,
      updatedAt: new Date().toISOString(),
      lastAgentReadRevision: revision,
      userMutatedSinceAgentRead: false,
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
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let foundTitle = "";
    let prevStatus: ChecklistStatus = "todo";
    let found = false;
    const blocks = existing.blocks.map((block) => {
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

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: `checklist (${blockId})`,
        summary: `Changed "${foundTitle}" status: ${prevStatus} → ${status}`,
        before: prevStatus,
        after: status,
      },
      `checklist (${blockId})::${itemId}`,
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
    let found = false;

    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "checklist") return block;
      found = true;
      if (action.kind === "add") {
        const newId = `item_${randomUUID().slice(0, 6)}`;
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

    const pendingEdits = this.pushEdit(existing, {
      target: `checklist (${blockId})`,
      summary,
      before,
      after,
    });

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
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
    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "markdown") return block;
      found = true;
      prevContent = block.content;
      return { ...block, content };
    });

    if (!found) {
      throw new Error(`Markdown block "${blockId}" not found`);
    }

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: `markdown (${blockId})`,
        summary: "Edited markdown content",
        before: prevContent,
        after: content,
      },
      `markdown (${blockId})`,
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
    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "table") return block;
      if (rowIndex < 0 || rowIndex >= block.rows.length) return block;
      found = true;
      prevVal = block.rows[rowIndex][colKey];
      const rows = block.rows.map((r, i) =>
        i === rowIndex ? { ...r, [colKey]: value } : r,
      );
      return { ...block, rows };
    });

    if (!found) {
      throw new Error(`Table cell (${rowIndex}, ${colKey}) not found in "${blockId}"`);
    }

    const pendingEdits = this.pushEdit(existing, {
      target: `table (${blockId})`,
      summary: `Edited row ${rowIndex + 1} · ${colKey}`,
      before: prevVal === null || prevVal === undefined ? "" : String(prevVal),
      after: value === null ? "" : String(value),
    });

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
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
    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "table") return block;
      found = true;
      if (action.kind === "add") {
        const emptyRow: Record<string, string | number | boolean | null> = {};
        for (const col of block.columns) emptyRow[col.key] = "";
        summary = `Added row ${block.rows.length + 1}`;
        return { ...block, rows: [...block.rows, emptyRow] };
      }
      summary = `Removed row ${action.rowIndex + 1}`;
      return {
        ...block,
        rows: block.rows.filter((_, idx) => idx !== action.rowIndex),
      };
    });

    if (!found) {
      throw new Error(`Table block "${blockId}" not found`);
    }

    const pendingEdits = this.pushEdit(existing, {
      target: `table (${blockId})`,
      summary,
    });

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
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

    const pendingEdits = this.pushEdit(existing, {
      target: "Canvas layout",
      summary: meta?.summary ?? "Edited canvas HTML/prose",
      before: meta?.before,
      after: meta?.after,
    });

    return this.save({
      ...existing,
      layout,
      pendingEdits,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead: true,
    });
  }

  clearPendingEdits(threadId: string): ScratchpadDocument | null {
    const existing = this.get(threadId);
    if (!existing) return null;
    if ((existing.pendingEdits ?? []).length === 0) return existing;
    return this.save({
      ...existing,
      pendingEdits: [],
      userMutatedSinceAgentRead: false,
      lastAgentReadRevision: existing.revision,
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
    const blocks = existing.blocks.map((block) => {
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
    const blocks = existing.blocks.map((block) => {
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
    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "board") return block;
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
      return { ...block, columns: nextCols };
    });

    if (!found) {
      throw new Error(`Board card "${cardId}" or column "${targetColumnId}" not found`);
    }

    const pendingEdits = this.pushEdit(existing, {
      target: `board (${blockId})`,
      summary,
    });

    return this.save({
      ...existing,
      blocks,
      pendingEdits,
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
    const blocks = existing.blocks.map((block) => {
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

    const pendingEdits = this.pushEdit(
      existing,
      {
        target: `acceptance (${blockId})`,
        summary: `Set "${criterion.slice(0, 80)}": ${prevStatus} → ${status}`,
      },
      `acceptance (${blockId})::${itemId}`,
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

  selectVariant(
    threadId: string,
    blockId: string,
    selectedId: string | null,
  ): ScratchpadDocument {
    const existing = this.get(threadId);
    if (!existing) throw new Error("Scratchpad not found for thread");

    let found = false;
    let label = "";
    const blocks = existing.blocks.map((block) => {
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

    const tasks = (existing.tasks ?? []).map((task) => {
      if (task.id !== taskId) return task;
      found = true;
      const next: ScratchpadTask = { ...task };
      const parts: string[] = [];

      if (patch.title !== undefined && patch.title.trim() !== task.title) {
        before = task.title;
        after = patch.title.trim();
        next.title = after;
        parts.push(`renamed "${before}" → "${after}"`);
      }
      if (patch.status !== undefined && patch.status !== task.status) {
        if (before === undefined) {
          before = task.status;
          after = patch.status;
        }
        parts.push(`status ${task.status} → ${patch.status}`);
        next.status = patch.status;
      }
      if (patch.column !== undefined) {
        if (patch.column === null || !patch.column.trim()) delete next.column;
        else {
          next.column = patch.column.trim();
          parts.push(`column → ${next.column}`);
        }
      }
      if (patch.detail !== undefined) {
        if (patch.detail === null || !patch.detail.trim()) delete next.detail;
        else next.detail = patch.detail.trim();
      }
      if (patch.tag !== undefined) {
        if (patch.tag === null || !patch.tag.trim()) delete next.tag;
        else next.tag = patch.tag.trim();
      }
      if (patch.tone !== undefined) {
        if (patch.tone === null) delete next.tone;
        else next.tone = patch.tone;
      }
      if (patch.dueAt !== undefined) {
        if (patch.dueAt === null || !patch.dueAt.trim()) delete next.dueAt;
        else next.dueAt = patch.dueAt.trim();
      }
      if (patch.files !== undefined) {
        if (patch.files.length === 0) delete next.files;
        else next.files = patch.files;
      }
      if (patch.priority !== undefined) {
        if (patch.priority === null) delete next.priority;
        else next.priority = patch.priority;
      }

      summary =
        parts.length > 0
          ? `Task "${next.title}" (${taskId}): ${parts.join(", ")}`
          : `Updated task "${next.title}" (${taskId})`;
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
          `tasks::${taskId}`,
        );

    const revision = existing.revision + 1;
    return this.save({
      ...existing,
      tasks,
      pendingEdits,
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

    let found = false;
    let mergedState: Record<string, unknown> = {};
    const blocks = existing.blocks.map((block) => {
      if (block.id !== blockId || block.type !== "html") return block;
      found = true;
      mergedState = { ...(block.state ?? {}), ...state };
      return {
        ...block,
        state: mergedState,
      };
    });

    if (!found) {
      throw new Error(`HTML block "${blockId}" not found`);
    }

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

    const annotation: ScratchpadAnnotation = {
      id: `note_${randomUUID().slice(0, 8)}`,
      blockId: input.blockId,
      anchor: input.anchor,
      body: input.body.trim(),
      ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
      author: input.author ?? "user",
      resolved: false,
      replies: [],
      createdAt: new Date().toISOString(),
    };

    return this.save({
      ...existing,
      annotations: [...existing.annotations, annotation],
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      userMutatedSinceAgentRead:
        input.author === "agent" ? existing.userMutatedSinceAgentRead : true,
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
      };
    });

    if (!found) {
      throw new Error(`Annotation "${annotationId}" not found`);
    }

    return this.save({
      ...existing,
      annotations,
      revision: existing.revision + 1,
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
    if (
      existing.lastAgentReadRevision === existing.revision &&
      !existing.userMutatedSinceAgentRead &&
      (existing.pendingEdits ?? []).length === 0
    ) {
      return existing;
    }
    return this.save({
      ...existing,
      pendingEdits: [],
      lastAgentReadRevision: existing.revision,
      userMutatedSinceAgentRead: false,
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
          `- **Show, don't write walls of text**: fit the typed block to the data — KPIs/counts: \`metrics\`; flows/systems: \`diagram\` (Mermaid); tasks/plans: canonical \`tasks[]\` projected into \`checklist\`/\`board\`/\`timeline\`; tradeoffs: \`decision\` or \`variants\`; structured comparisons: \`table\`; trends: \`chart\`; verification: \`acceptance\`; multi-file review: \`code_tour\`; before/after shots: \`compare\`; interactive mockups: \`html\`. Keep \`markdown\` blocks short (1–4 lines or tight callouts); break long prose into visual blocks or a multi-column \`layout\` grid. Give a 1–2 sentence verdict in chat without restating the canvas.`,
          `- **Update incrementally**: use \`scratchpad_upsert_block\` and \`scratchpad_task_update\` in place instead of rewriting the whole canvas.`,
          `- **Sub-tabs**: ${splitRule}`,
        ].join("\n"),
      );
    }

    const doc = this.get(threadId);
    if (doc) {
      const unresolvedUser = doc.annotations.filter(
        (a) => !a.resolved && a.author === "user",
      ).length;
      const pendingEditCount = (doc.pendingEdits ?? []).length;
      const hasUserEdits =
        doc.userMutatedSinceAgentRead || pendingEditCount > 0;
      if (unresolvedUser > 0 || hasUserEdits) {
        const parts: string[] = [];
        if (pendingEditCount > 0) {
          parts.push(
            `${pendingEditCount} manual user edit${pendingEditCount === 1 ? "" : "s"}`,
          );
        } else if (doc.userMutatedSinceAgentRead) {
          parts.push("user edits since your last read");
        }
        if (unresolvedUser > 0) {
          parts.push(
            `${unresolvedUser} unresolved user annotation${unresolvedUser === 1 ? "" : "s"}`,
          );
        }
        lines.push(
          `Scratchpad ${JSON.stringify(doc.title)} has ${parts.join(" and ")}. Call scratchpad_read to inspect them.`,
        );
      }
    }

    return lines.length > 0 ? lines.join("\n\n") : null;
  }
}
