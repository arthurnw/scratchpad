import {
  SessionAccessModeSchema,
  type SessionAccessMode,
} from "@arthurnw/scratchpad-core";

export interface DetectedCaller {
  caller: string | null;
  agent: string | null;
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
    return { caller: cleanExplicit, agent: detectedAgent };
  }

  const fromEnv = env.SCRATCHPAD_CALLER?.trim();
  if (fromEnv) {
    return { caller: fromEnv, agent: detectedAgent };
  }

  if (env.BB_THREAD_ID?.trim()) {
    return { caller: `bb:${env.BB_THREAD_ID.trim()}`, agent: "bb" };
  }
  if (env.CLAUDE_SESSION_ID?.trim()) {
    return {
      caller: `claude-code:${env.CLAUDE_SESSION_ID.trim()}`,
      agent: "claude-code",
    };
  }
  if (env.CODEX_THREAD_ID?.trim()) {
    return { caller: `codex:${env.CODEX_THREAD_ID.trim()}`, agent: "codex" };
  }
  if (env.PI_SESSION_ID?.trim()) {
    return { caller: `pi:${env.PI_SESSION_ID.trim()}`, agent: "pi" };
  }
  if (env.CLAUDECODE?.trim()) {
    return { caller: "claude-code", agent: "claude-code" };
  }

  return { caller: null, agent: null };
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
