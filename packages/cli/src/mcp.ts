import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  AnnotationAnchorSchema,
  ChecklistStatusSchema,
  ScratchpadBlockSchema,
  ScratchpadPageSchema,
  ScratchpadTaskSchema,
  SessionAccessModeSchema,
  SessionGrantAccessSchema,
  TaskPrioritySchema,
  ToneSchema,
  formatCompactOutline,
  formatPendingUserUpdatesNotice,
  summarizeDocumentForAgent,
  type ScratchpadDocument,
  type SessionAccessMode,
  type SessionGrantAccess,
} from "@arthurnw/scratchpad-core";
import { z } from "zod";
import { detectCallerFromEnv, resolveMcpSessionId } from "./caller.ts";
import {
  createStandaloneContext,
  ensureHttpServer,
  notifyHttpServer,
  type EnsureHttpServerResult,
  type StandaloneContext,
} from "./server.ts";

export async function runMcpServer(opts?: {
  sessionId?: string;
  port?: number;
  workspaceRoot?: string;
  skipIfEnv?: string[];
  caller?: string;
  defaultAccessMode?: SessionAccessMode;
  daemon?: boolean;
}) {
  const skipReason =
    process.env.SCRATCHPAD_DISABLE_MCP === "1" ||
    process.env.SCRATCHPAD_DISABLE_MCP?.toLowerCase() === "true" ||
    (opts?.skipIfEnv ?? []).some((name) => Boolean(process.env[name]?.trim()));

  if (skipReason) {
    // Connect as a silent 0-tool, 0-instruction MCP server so hosts that already
    // embed Scratchpad natively see no duplicate tools and no MCP connection errors.
    const noopServer = new McpServer({
      name: "scratchpad",
      version: "0.1.0",
    });
    const transport = new StdioServerTransport();
    await noopServer.connect(transport);
    return;
  }

  const workspaceRoot = opts?.workspaceRoot ?? process.cwd();
  const detected = detectCallerFromEnv(opts?.caller);
  const resolvedSession = resolveMcpSessionId({
    explicitSessionId: opts?.sessionId,
    workspaceRoot,
    agent: detected.agent,
  });
  const defaultSession = resolvedSession.sessionId;
  const mcpAgent = detected.agent ?? "mcp";
  const mcpCaller =
    detected.sessionScoped && detected.caller
      ? detected.caller
      : `${mcpAgent}:${defaultSession}`;
  const ctx: StandaloneContext = createStandaloneContext({
    workspaceRoot,
    defaultAccessMode: opts?.defaultAccessMode,
  });

  function checkOrDeny(sid: string, required: SessionGrantAccess) {
    const check = ctx.store.checkAccess(sid, mcpCaller, required);
    if (!check.allowed) {
      return {
        isError: true as const,
        content: [
          {
            type: "text" as const,
            text: `${check.reason ?? "Access denied"}\nHint: Call scratchpad_session_access with action "request", sessionId "${sid}", access "${required}", or have the owner grant "${mcpCaller}".`,
          },
        ],
      };
    }
    if (required === "write") {
      ctx.store.ensureSessionMeta(sid, {
        owner: mcpCaller,
        agent: mcpAgent,
        workspace: ctx.workspaceRoot,
      });
    }
    return null;
  }

  function isOwnerOrUnowned(sid: string): boolean {
    const meta = ctx.store.getSessionMeta(sid);
    return !meta || !meta.owner || meta.owner === mcpCaller;
  }

  // Ensure a local HTTP + SSE UI server is running (shared daemon or fallback)
  let httpServer: EnsureHttpServerResult | null = null;
  let uiBaseUrl = `http://127.0.0.1:${opts?.port ?? 4319}`;
  try {
    httpServer = await ensureHttpServer(ctx, {
      port: opts?.port ?? 4319,
      daemon: opts?.daemon,
      defaultAccessMode: opts?.defaultAccessMode,
    });
    uiBaseUrl = httpServer.url;
  } catch {
    // Keep fallback URL; MCP tools still work directly against SQLite
  }

  const sessionUrl = (sid: string) =>
    `${uiBaseUrl}/?session=${encodeURIComponent(sid)}`;

  const localPublish = ctx.publish;
  ctx.publish = (signal) => {
    localPublish(signal);
    if (httpServer && httpServer.mode !== "in-process") {
      notifyHttpServer(httpServer.url, signal);
    }
  };

  const prefs = ctx.prefs.get();
  const ambientHint = ctx.store.getAmbientHint(defaultSession, {
    proactive: prefs.proactiveAgent,
    pageSplitThreshold: prefs.pageSplitThreshold,
  });
  const sessionNote = `Default Scratchpad session for this agent: "${defaultSession}" (${sessionUrl(defaultSession)}). Omit sessionId to write to your own isolated scratchpad, or pass another sessionId to collaborate.`;
  const instructions = ambientHint
    ? `${ambientHint}\n\n${sessionNote}`
    : sessionNote;

  const server = new McpServer(
    {
      name: "scratchpad",
      version: "0.1.0",
    },
    instructions ? { instructions } : undefined,
  );

  const withPendingNotice = (
    text: string,
    doc: ScratchpadDocument | null,
  ): string => {
    if (!doc) return text;
    const notice = formatPendingUserUpdatesNotice(doc);
    return notice ? `${text}\n\n${notice}` : text;
  };

  server.tool(
    "scratchpad_set",
    "Create or replace the Scratchpad document with an optional HTML/CSS layout (<block id='...' /> slots), optional sub-tab pages, and strongly-typed interactive blocks (use `choices` for open decisions/questions with options, `decision` for weighted scoring matrices, `checklist`/`board`/`timeline` for tasks).",
    {
      sessionId: z.string().min(1).optional(),
      title: z.string().min(1).max(200).optional(),
      subtitle: z.string().max(400).optional(),
      layout: z.string().max(200_000).nullable().optional(),
      pages: z.array(ScratchpadPageSchema).max(20).nullable().optional(),
      tasks: z.array(ScratchpadTaskSchema).max(500).optional(),
      blocks: z.array(ScratchpadBlockSchema).max(100).default([]),
      clearAnnotations: z.boolean().optional(),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      const existingBeforeSet = ctx.store.get(sid);
      const doc = ctx.store.setDoc(sid, args);
      ctx.publish({ threadId: sid, revision: doc.revision, source: "agent", autoOpen: true });
      const baseText = `Updated scratchpad "${doc.title}" (rev ${doc.revision}, ${doc.blocks.length} block(s)). View at ${sessionUrl(sid)}\n${formatCompactOutline(doc)}`;
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(baseText, existingBeforeSet),
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_upsert_block",
    "Add or update a single block by id without rewriting sibling blocks or layout. Optionally assign it to a sub-tab via pageId/pageTitle, or set collapsed: true on settled deep-dives. Use `choices` for interactive decisions/questions with options (never `checklist` or `markdown`).",
    {
      sessionId: z.string().min(1).optional(),
      block: ScratchpadBlockSchema,
      title: z.string().min(1).max(200).optional(),
      subtitle: z.string().max(400).optional(),
      position: z.enum(["start", "end"]).optional(),
      afterBlockId: z.string().min(1).optional(),
      pageId: z.string().min(1).max(120).optional(),
      pageTitle: z.string().min(1).max(80).optional(),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      const doc = ctx.store.upsertBlock(sid, args);
      ctx.publish({ threadId: sid, revision: doc.revision, source: "agent", autoOpen: true });
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(
              `Upserted ${args.block.type} block "${args.block.id}" (rev ${doc.revision}). View at ${sessionUrl(sid)}\n${formatCompactOutline(doc)}`,
              doc,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_remove_block",
    "Remove a block by id from the Scratchpad.",
    {
      sessionId: z.string().min(1).optional(),
      blockId: z.string().min(1),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      const doc = ctx.store.removeBlock(sid, args.blockId);
      if (!doc) {
        return { content: [{ type: "text", text: "Scratchpad is empty." }] };
      }
      ctx.publish({ threadId: sid, revision: doc.revision, source: "agent" });
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(
              `Removed block "${args.blockId}" (rev ${doc.revision}).\n${formatCompactOutline(doc)}`,
              doc,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_read",
    "Read current Scratchpad state, user manual edits, interactive widget values, and all user annotations.",
    {
      sessionId: z.string().min(1).optional(),
      includeRawJson: z.boolean().optional(),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "read");
      if (denied) return denied;
      const docBeforeClear = ctx.store.get(sid);
      if (!docBeforeClear) {
        return {
          content: [
            {
              type: "text",
              text: `No scratchpad yet for session "${sid}". View at ${sessionUrl(sid)}`,
            },
          ],
        };
      }
      const summary = summarizeDocumentForAgent(docBeforeClear);
      ctx.store.markAgentRead(sid);
      return {
        content: [
          {
            type: "text",
            text: args.includeRawJson
              ? `${summary}\n\n\`\`\`json\n${JSON.stringify(docBeforeClear, null, 2)}\n\`\`\``
              : summary,
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_comment",
    "Add an agent comment thread on a block or the whole document (blockId: '__canvas__').",
    {
      sessionId: z.string().min(1).optional(),
      blockId: z.string().min(1).default("__canvas__"),
      anchor: AnnotationAnchorSchema.optional(),
      body: z.string().min(1).max(4000),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      const doc = ctx.store.addAnnotation(sid, {
        blockId: args.blockId,
        anchor: args.anchor,
        body: args.body,
        author: "agent",
      });
      ctx.publish({ threadId: sid, revision: doc.revision, source: "agent" });
      const added = doc.annotations[doc.annotations.length - 1];
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(
              `Added comment ${added.id} on ${args.blockId}.`,
              doc,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_reply",
    "Reply inside an existing annotation thread (by annotationId), optionally resolving it in the same call.",
    {
      sessionId: z.string().min(1).optional(),
      annotationId: z.string().min(1),
      body: z.string().min(1).max(4000),
      resolve: z.boolean().default(false),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      try {
        const doc = args.resolve
          ? ctx.store.resolveAnnotation(sid, args.annotationId, true, true, args.body)
          : ctx.store.replyToAnnotation(sid, args.annotationId, {
              body: args.body,
              author: "agent",
            });
        ctx.publish({ threadId: sid, revision: doc.revision, source: "agent" });
        return {
          content: [
            {
              type: "text",
              text: withPendingNotice(
                `Replied to ${args.annotationId}${args.resolve ? " and resolved it" : ""} (rev ${doc.revision}).`,
                doc,
              ),
            },
          ],
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Annotation not found";
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `${msg}\nHint: Call scratchpad_read to list current annotation IDs.`,
            },
          ],
        };
      }
    },
  );

  server.tool(
    "scratchpad_resolve_annotation",
    "Resolve (or reopen) user annotations, optionally nesting an agent reply in the thread.",
    {
      sessionId: z.string().min(1).optional(),
      annotationIds: z.array(z.string().min(1)).min(1).max(50),
      resolved: z.boolean().default(true),
      reply: z.string().max(4000).optional(),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      let doc = null;
      for (const id of args.annotationIds) {
        try {
          doc = ctx.store.resolveAnnotation(sid, id, args.resolved, true, args.reply);
        } catch {
          // skip missing
        }
      }
      if (doc) {
        ctx.publish({ threadId: sid, revision: doc.revision, source: "agent" });
      }
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(
              `Updated ${args.annotationIds.length} annotation(s).`,
              doc ?? ctx.store.get(sid),
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_checklist_status",
    "Set the status (todo, in_progress, done, or blocked) of a single item in a checklist block without rewriting the block.",
    {
      sessionId: z.string().min(1).optional(),
      blockId: z.string().min(1),
      itemId: z.string().min(1),
      status: ChecklistStatusSchema,
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      const doc = ctx.store.toggleChecklistItem(
        sid,
        args.blockId,
        args.itemId,
        args.status,
        true,
      );
      ctx.publish({ threadId: sid, revision: doc.revision, source: "agent" });
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(
              `Updated checklist item "${args.blockId}/${args.itemId}" to [${args.status}] (rev ${doc.revision}).`,
              doc,
            ),
          },
        ],
      };
    },
  );

  // Granular first-class task tools
  server.tool(
    "scratchpad_task_list",
    "List canonical tasks in the Scratchpad (optionally filtered by status, tag, priority, or search) without loading prose.",
    {
      sessionId: z.string().min(1).optional(),
      status: z.array(ChecklistStatusSchema).optional(),
      tag: z.string().max(40).optional(),
      priority: TaskPrioritySchema.optional(),
      search: z.string().max(200).optional(),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "read");
      if (denied) return denied;
      const tasks = ctx.store.listTasks(sid, {
        status: args.status,
        tag: args.tag,
        priority: args.priority,
        search: args.search,
      });
      const currentDoc = ctx.store.get(sid);
      if (tasks.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: withPendingNotice("No matching tasks.", currentDoc),
            },
          ],
        };
      }
      const lines = tasks.map((t) => {
        const meta = [
          t.priority ? `p:${t.priority}` : null,
          t.tag ? `#${t.tag}` : null,
          t.dueAt ? `due:${t.dueAt}` : null,
        ]
          .filter(Boolean)
          .join(" ");
        return `- [${t.status}] (${t.id}) ${t.title}${meta ? ` [${meta}]` : ""}${t.detail ? ` — ${t.detail}` : ""}`;
      });
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(lines.join("\n"), currentDoc),
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_task_add",
    "Add a single canonical task to the Scratchpad. Automatically appears in any checklist, board, or timeline block with source: 'tasks'.",
    {
      sessionId: z.string().min(1).optional(),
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
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      const { doc, task } = ctx.store.addTask(sid, args, true);
      ctx.publish({ threadId: sid, revision: doc.revision, source: "agent" });
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(
              `Added task (${task.id}) [${task.status}] "${task.title}".`,
              doc,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_task_update",
    "Atomically update a single canonical task's status, title, detail, tag, column, dueAt, or priority without rewriting any block.",
    {
      sessionId: z.string().min(1).optional(),
      taskId: z.string().min(1),
      title: z.string().min(1).max(400).optional(),
      detail: z.string().max(2000).nullable().optional(),
      status: ChecklistStatusSchema.optional(),
      column: z.string().max(80).nullable().optional(),
      tag: z.string().max(40).nullable().optional(),
      tone: ToneSchema.nullable().optional(),
      dueAt: z.string().max(80).nullable().optional(),
      files: z.array(z.string().max(400)).max(20).optional(),
      priority: TaskPrioritySchema.nullable().optional(),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      const doc = ctx.store.updateTask(sid, args.taskId, args, true);
      ctx.publish({ threadId: sid, revision: doc.revision, source: "agent" });
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(
              `Updated task (${args.taskId}) (rev ${doc.revision}).`,
              doc,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_task_remove",
    "Remove a canonical task by id.",
    {
      sessionId: z.string().min(1).optional(),
      taskId: z.string().min(1),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const denied = checkOrDeny(sid, "write");
      if (denied) return denied;
      const doc = ctx.store.removeTask(sid, args.taskId, true);
      ctx.publish({ threadId: sid, revision: doc.revision, source: "agent" });
      return {
        content: [
          {
            type: "text",
            text: withPendingNotice(`Removed task (${args.taskId}).`, doc),
          },
        ],
      };
    },
  );

  // Session discovery & cross-session permissions
  server.tool(
    "scratchpad_session_list",
    "List or search Scratchpad sessions with metadata (owner, agent, workspace, accessMode, tags, counts, pending requests). Matches search across id, metadata, and readable content (title, blocks, tasks, notes).",
    {
      search: z.string().min(1).max(200).optional(),
      owner: z.string().min(1).optional(),
      agent: z.string().min(1).optional(),
      workspace: z.string().min(1).optional(),
      tag: z.string().min(1).optional(),
      accessMode: SessionAccessModeSchema.optional(),
    },
    async (args) => {
      const sessions = ctx.store.listSessions({
        caller: mcpCaller,
        search: args.search,
        owner: args.owner,
        agent: args.agent,
        workspace: args.workspace,
        tag: args.tag,
        accessMode: args.accessMode,
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(sessions, null, 2),
          },
        ],
      };
    },
  );

  server.tool(
    "scratchpad_session_access",
    "Inspect or manage cross-session access permissions (status, set_mode, grant, revoke, request, approve, deny).",
    {
      sessionId: z.string().min(1).optional(),
      action: z.enum([
        "status",
        "set_mode",
        "grant",
        "revoke",
        "request",
        "approve",
        "deny",
      ]),
      mode: SessionAccessModeSchema.optional(),
      grantee: z.string().min(1).max(200).optional(),
      access: SessionGrantAccessSchema.optional(),
      reason: z.string().max(500).optional(),
      requestId: z.string().min(1).optional(),
    },
    async (args) => {
      const sid = args.sessionId ?? defaultSession;
      const rev = ctx.store.get(sid)?.revision ?? 0;

      if (args.action === "status") {
        const meta = ctx.store.getSessionMeta(sid);
        const grants = isOwnerOrUnowned(sid) ? ctx.store.listGrants(sid) : [];
        const requests = isOwnerOrUnowned(sid)
          ? ctx.store.listAccessRequests(sid, "pending")
          : ctx.store
              .listAccessRequests(sid, "all")
              .filter((r) => r.requester === mcpCaller);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { caller: mcpCaller, meta, grants, requests },
                null,
                2,
              ),
            },
          ],
        };
      }

      if (args.action === "request") {
        const req = ctx.store.requestAccess(
          sid,
          mcpCaller,
          args.access ?? "read",
          args.reason,
        );
        ctx.publish({ threadId: sid, revision: rev, source: "agent" });
        return {
          content: [
            {
              type: "text",
              text: `Requested ${req.access} access to "${sid}" (request ${req.id}, status: ${req.status}).`,
            },
          ],
        };
      }

      if (!isOwnerOrUnowned(sid)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Only the owning session can perform "${args.action}" on "${sid}".`,
            },
          ],
        };
      }

      if (args.action === "set_mode") {
        if (!args.mode) {
          return {
            isError: true,
            content: [{ type: "text", text: "mode is required for set_mode." }],
          };
        }
        const meta = ctx.store.updateSessionMeta(sid, { accessMode: args.mode });
        ctx.publish({ threadId: sid, revision: rev, source: "agent" });
        return {
          content: [
            {
              type: "text",
              text: `Set access mode for "${sid}" to "${meta.accessMode}".`,
            },
          ],
        };
      }

      if (args.action === "grant") {
        if (!args.grantee) {
          return {
            isError: true,
            content: [{ type: "text", text: "grantee is required for grant." }],
          };
        }
        const grant = ctx.store.grantAccess(
          sid,
          args.grantee,
          args.access ?? "read",
          mcpCaller,
        );
        ctx.publish({ threadId: sid, revision: rev, source: "agent" });
        return {
          content: [
            {
              type: "text",
              text: `Granted ${grant.access} access on "${sid}" to "${grant.grantee}".`,
            },
          ],
        };
      }

      if (args.action === "revoke") {
        if (!args.grantee) {
          return {
            isError: true,
            content: [{ type: "text", text: "grantee is required for revoke." }],
          };
        }
        const revoked = ctx.store.revokeAccess(sid, args.grantee);
        ctx.publish({ threadId: sid, revision: rev, source: "agent" });
        return {
          content: [
            {
              type: "text",
              text: revoked
                ? `Revoked access on "${sid}" for "${args.grantee}".`
                : `No grant found for "${args.grantee}" on "${sid}".`,
            },
          ],
        };
      }

      if (args.action === "approve" || args.action === "deny") {
        if (!args.requestId) {
          return {
            isError: true,
            content: [{ type: "text", text: "requestId is required." }],
          };
        }
        const decision = args.action === "approve" ? "approved" : "denied";
        const res = ctx.store.resolveAccessRequest(
          sid,
          args.requestId,
          decision,
          mcpCaller,
        );
        ctx.publish({ threadId: sid, revision: rev, source: "agent" });
        return {
          content: [
            {
              type: "text",
              text: `${decision === "approved" ? "Approved" : "Denied"} request ${res.request.id} for "${res.request.requester}" (${res.request.access}).`,
            },
          ],
        };
      }

      return { isError: true, content: [{ type: "text", text: "Unknown action." }] };
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}
