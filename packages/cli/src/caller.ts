import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import {
  SessionAccessModeSchema,
  type SessionAccessMode,
} from "@arthurnw/scratchpad-core";

export interface DetectedCaller {
  caller: string | null;
  agent: string | null;
  /** True when caller is already scoped to a specific session/thread (not a generic agent name). */
  sessionScoped: boolean;
}

export function detectCallerFromEnv(
  explicitCaller?: string,
  env: NodeJS.ProcessEnv = process.env,
): DetectedCaller {
  const cleanExplicit = explicitCaller?.trim();
  const detectedAgent = env.BB_THREAD_ID?.trim()
    ? "bb"
    : env.CLAUDE_SESSION_ID?.trim() || env.CLAUDECODE?.trim()
      ? "claude-code"
      : env.CODEX_THREAD_ID?.trim()
        ? "codex"
        : env.PI_SESSION_ID?.trim()
          ? "pi"
          : null;

  if (cleanExplicit) {
    return { caller: cleanExplicit, agent: detectedAgent, sessionScoped: true };
  }

  const fromEnv = env.SCRATCHPAD_CALLER?.trim();
  if (fromEnv) {
    return { caller: fromEnv, agent: detectedAgent, sessionScoped: true };
  }

  if (env.BB_THREAD_ID?.trim()) {
    return { caller: `bb:${env.BB_THREAD_ID.trim()}`, agent: "bb", sessionScoped: true };
  }
  if (env.CLAUDE_SESSION_ID?.trim()) {
    return {
      caller: `claude-code:${env.CLAUDE_SESSION_ID.trim()}`,
      agent: "claude-code",
      sessionScoped: true,
    };
  }
  if (env.CODEX_THREAD_ID?.trim()) {
    return { caller: `codex:${env.CODEX_THREAD_ID.trim()}`, agent: "codex", sessionScoped: true };
  }
  if (env.PI_SESSION_ID?.trim()) {
    return { caller: `pi:${env.PI_SESSION_ID.trim()}`, agent: "pi", sessionScoped: true };
  }
  if (env.CLAUDECODE?.trim()) {
    return { caller: "claude-code", agent: "claude-code", sessionScoped: false };
  }

  return { caller: null, agent: null, sessionScoped: false };
}

function sanitizeSessionSlug(raw: string, maxLen = 24): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen)
    .replace(/-+$/g, "");
}

export interface ResolvedMcpSession {
  sessionId: string;
  generated: boolean;
}

/**
 * Resolve the default session ID for an MCP server instance so parallel agents
 * each get their own isolated scratchpad unless an explicit session is pinned.
 */
export function resolveMcpSessionId(opts?: {
  explicitSessionId?: string;
  workspaceRoot?: string;
  agent?: string | null;
  env?: NodeJS.ProcessEnv;
}): ResolvedMcpSession {
  const env = opts?.env ?? process.env;

  const explicit = opts?.explicitSessionId?.trim();
  if (explicit) return { sessionId: explicit, generated: false };

  const fromEnv = env.SCRATCHPAD_SESSION?.trim();
  if (fromEnv) return { sessionId: fromEnv, generated: false };

  // Deterministic per-host-session IDs so resuming a session reconnects to its canvas.
  if (env.BB_THREAD_ID?.trim()) {
    return { sessionId: `bb-${env.BB_THREAD_ID.trim()}`, generated: false };
  }
  if (env.CLAUDE_SESSION_ID?.trim()) {
    return { sessionId: `claude-${env.CLAUDE_SESSION_ID.trim()}`, generated: false };
  }
  if (env.CODEX_THREAD_ID?.trim()) {
    return { sessionId: `codex-${env.CODEX_THREAD_ID.trim()}`, generated: false };
  }
  if (env.PI_SESSION_ID?.trim()) {
    return { sessionId: `pi-${env.PI_SESSION_ID.trim()}`, generated: false };
  }

  // No host session ID in env (common for stdio MCP servers): mint a unique ID per process.
  const ws = opts?.workspaceRoot ? path.resolve(opts.workspaceRoot) : "";
  const home = path.resolve(os.homedir());
  const base = ws && ws !== home && ws !== path.parse(ws).root ? path.basename(ws) : "";
  const wsSlug = base && !base.startsWith(".") ? sanitizeSessionSlug(base) : "";
  const prefix = wsSlug || sanitizeSessionSlug(opts?.agent || "session") || "session";
  const suffix = crypto.randomBytes(3).toString("hex");
  return { sessionId: `${prefix}-${suffix}`, generated: true };
}

export function resolvePermissionMode(
  flagValue?: string,
  env: NodeJS.ProcessEnv = process.env,
): SessionAccessMode {
  const raw = flagValue?.trim() || env.SCRATCHPAD_PERMISSION_MODE?.trim() || "read-only";
  const parsed = SessionAccessModeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid permission mode "${raw}". Expected one of: read-only, private, open.`,
    );
  }
  return parsed.data;
}
