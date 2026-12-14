import {
  ScratchpadAdapterProvider,
  ScratchpadView,
  sanitizeMarkdownHtml,
  type ScratchpadAdapter,
  type ScratchpadTransport,
} from "@arthurnw/scratchpad-ui";
import { ScratchpadMermaid } from "@arthurnw/scratchpad-ui/mermaid";
import { PersonalNotesEditor } from "@arthurnw/scratchpad-ui/personal-notes";
import { slugifyFilename } from "@arthurnw/scratchpad-core/export";
import type {
  SessionAccessRequest,
  SessionSummary,
} from "@arthurnw/scratchpad-core/schema";
import type { SelectedLineRange } from "@pierre/diffs";
import { File as PierreFile, PatchDiff } from "@pierre/diffs/react";
import * as LucideIcons from "lucide-react";
import { marked } from "marked";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Scratchpad-Role": "user",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error((await res.text()) || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

function createHttpTransport(): ScratchpadTransport {
  return {
    get: (id) => apiJson(`/api/doc/${encodeURIComponent(id)}`),
    upsertBlock: (id, input) => {
      const qs = new URLSearchParams({ source: "user" });
      if (input.pageId) qs.set("pageId", input.pageId);
      if (input.pageTitle) qs.set("pageTitle", input.pageTitle);
      if (input.afterBlockId) qs.set("afterBlockId", input.afterBlockId);
      if (input.position) qs.set("position", input.position);
      return apiJson(
        `/api/doc/${encodeURIComponent(id)}/blocks/${encodeURIComponent(input.block.id)}?${qs.toString()}`,
        {
          method: "PUT",
          body: JSON.stringify(input.block),
        },
      );
    },
    removeBlock: (id, blockId) =>
      apiJson(
        `/api/doc/${encodeURIComponent(id)}/blocks/${encodeURIComponent(blockId)}?source=user`,
        { method: "DELETE" },
      ),
    reorderBlocks: (id, blockIds, pageId) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/blocks/reorder`, {
        method: "POST",
        body: JSON.stringify({ blockIds, ...(pageId ? { pageId } : {}) }),
      }),
    toggleChecklistItem: (id, blockId, itemId, status) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/checklist/toggle`, {
        method: "POST",
        body: JSON.stringify({ blockId, itemId, status }),
      }),
    editChecklist: (id, blockId, action) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/checklist/edit`, {
        method: "POST",
        body: JSON.stringify({ blockId, action }),
      }),
    updateMarkdown: (id, blockId, content) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/markdown`, {
        method: "POST",
        body: JSON.stringify({ blockId, content }),
      }),
    updateTableCell: (id, blockId, rowIndex, colKey, value) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/table/cell`, {
        method: "POST",
        body: JSON.stringify({ blockId, rowIndex, colKey, value }),
      }),
    editTableRows: (id, blockId, action) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/table/rows`, {
        method: "POST",
        body: JSON.stringify({ blockId, action }),
      }),
    updateDecision: (id, blockId, patch) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/decision`, {
        method: "POST",
        body: JSON.stringify({ blockId, ...patch }),
      }),
    updateChoice: (id, blockId, questionId, patch) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/choice`, {
        method: "POST",
        body: JSON.stringify({ blockId, questionId, ...patch }),
      }),
    updateInputs: (id, blockId, values) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/inputs`, {
        method: "POST",
        body: JSON.stringify({ blockId, values }),
      }),
    moveBoardCard: (id, blockId, cardId, targetColumnId, targetIndex) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/board/move`, {
        method: "POST",
        body: JSON.stringify({ blockId, cardId, targetColumnId, targetIndex }),
      }),
    updateAcceptanceStatus: (id, blockId, itemId, status) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/acceptance`, {
        method: "POST",
        body: JSON.stringify({ blockId, itemId, status }),
      }),
    selectVariant: (id, blockId, selectedId) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/variants`, {
        method: "POST",
        body: JSON.stringify({ blockId, selectedId }),
      }),
    updateHtmlState: (id, blockId, state) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/html-state`, {
        method: "POST",
        body: JSON.stringify({ blockId, state }),
      }),
    updateLayout: (id, layout, meta) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/layout`, {
        method: "POST",
        body: JSON.stringify({ layout, ...(meta ?? {}) }),
      }),
    addAnnotation: (id, blockId, body, anchor, images) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/annotations`, {
        method: "POST",
        body: JSON.stringify({ blockId, body, anchor, images }),
      }),
    updateAnnotation: (id, annotationId, patch) =>
      apiJson(
        `/api/doc/${encodeURIComponent(id)}/annotations/${encodeURIComponent(annotationId)}`,
        { method: "PATCH", body: JSON.stringify(patch) },
      ),
    updateAnnotationReply: (id, annotationId, replyId, patch) =>
      apiJson(
        `/api/doc/${encodeURIComponent(id)}/annotations/${encodeURIComponent(annotationId)}/replies/${encodeURIComponent(replyId)}`,
        { method: "PATCH", body: JSON.stringify(patch) },
      ),
    resolveAnnotation: (id, annotationId, resolved) =>
      apiJson(
        `/api/doc/${encodeURIComponent(id)}/annotations/${encodeURIComponent(annotationId)}/resolve`,
        { method: "POST", body: JSON.stringify({ resolved }) },
      ),
    deleteAnnotation: (id, annotationId) =>
      apiJson(
        `/api/doc/${encodeURIComponent(id)}/annotations/${encodeURIComponent(annotationId)}`,
        { method: "DELETE" },
      ),
    replyAnnotation: (id, annotationId, body, images) =>
      apiJson(
        `/api/doc/${encodeURIComponent(id)}/annotations/${encodeURIComponent(annotationId)}/reply`,
        { method: "POST", body: JSON.stringify({ body, images }) },
      ),
    uploadNoteImage: (id, dataUrl) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/note-images`, {
        method: "POST",
        body: JSON.stringify({ dataUrl }),
      }),
    clearPendingEdits: (id) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/clear-edits`, {
        method: "POST",
      }),
    clear: (id) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/clear`, { method: "POST" }),
    loadSnippet: (_id, filePath, from, to) => {
      const qs = new URLSearchParams({ path: filePath });
      if (from !== undefined) qs.set("from", String(from));
      if (to !== undefined) qs.set("to", String(to));
      return apiJson(`/api/snippet?${qs.toString()}`);
    },
    listRevisions: (id) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/revisions`),
    restoreRevision: (id, revision) =>
      apiJson(
        `/api/doc/${encodeURIComponent(id)}/revisions/${revision}/restore`,
        { method: "POST" },
      ),
    addTask: (id, input) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/tasks`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    updateTask: (id, taskId, patch) =>
      apiJson(
        `/api/doc/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`,
        { method: "PATCH", body: JSON.stringify(patch) },
      ),
    removeTask: (id, taskId) =>
      apiJson(
        `/api/doc/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`,
        { method: "DELETE" },
      ),
    reorderTasks: (id, taskIds) =>
      apiJson(`/api/doc/${encodeURIComponent(id)}/tasks/reorder`, {
        method: "POST",
        body: JSON.stringify({ taskIds }),
      }),
    getPrefs: () => apiJson("/api/prefs"),
    updatePrefs: (patch) =>
      apiJson("/api/prefs", { method: "PATCH", body: JSON.stringify(patch) }),
    getPersonalNotes: (sessionId) =>
      apiJson(`/api/doc/${encodeURIComponent(sessionId)}/personal-notes`),
    savePersonalNotes: (sessionId, html) =>
      apiJson(`/api/doc/${encodeURIComponent(sessionId)}/personal-notes`, {
        method: "PUT",
        body: JSON.stringify({ html }),
      }),
    subscribe: (sessionId, onSignal) => {
      const es = new EventSource(
        `/api/events?sessionId=${encodeURIComponent(sessionId)}`,
      );
      const handler = (ev: MessageEvent) => {
        try {
          onSignal(JSON.parse(ev.data));
        } catch {
          // ignore
        }
      };
      es.addEventListener("update", handler);
      return () => {
        es.removeEventListener("update", handler);
        es.close();
      };
    },
    resolveImageUrl: (_id, src) => {
      if (
        src.startsWith("https://") ||
        src.startsWith("http://") ||
        src.startsWith("data:image/")
      ) {
        return src;
      }
      return `/api/image?path=${encodeURIComponent(src)}`;
    },
    resolveNoteImageUrl: (relPath) =>
      `/api/note-image?path=${encodeURIComponent(relPath)}`,
  };
}

function StandaloneMarkdown({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const html = useMemo(
    () => sanitizeMarkdownHtml(String(marked.parse(content))),
    [content],
  );
  return (
    <div className={className} dangerouslySetInnerHTML={{ __html: html }} />
  );
}

function StandaloneDiff({
  patch,
  path: filePath,
  view = "unified",
}: {
  patch: string;
  path: string;
  view?: "unified" | "split";
}) {
  const normalized = patch.startsWith("diff --git")
    ? patch
    : `--- a/${filePath}\n+++ b/${filePath}\n${patch}`;
  return (
    <PatchDiff
      patch={normalized}
      options={{
        diffStyle: view,
        disableFileHeader: true,
        overflow: "scroll",
      }}
    />
  );
}

function StandaloneCode({
  content,
  path: filePath,
  themeMode,
  selectedRange,
  onSelectLines,
}: {
  content: string;
  path: string;
  baseLine: number;
  themeMode: "light" | "dark";
  selectedRange?: { start: number; end: number } | null;
  onSelectLines?: (range: { start: number; end: number } | null) => void;
}) {
  const fileObj = useMemo(
    () => ({ name: filePath, contents: content }),
    [filePath, content],
  );
  const options = useMemo(
    () => ({
      theme: (themeMode === "light" ? "github-light" : "github-dark") as never,
      themeType: themeMode,
      overflow: "scroll" as const,
      disableFileHeader: true,
      enableLineSelection: true,
      onLineSelectionEnd: (range: SelectedLineRange | null) => {
        onSelectLines?.(range ? { start: range.start, end: range.end } : null);
      },
    }),
    [themeMode, onSelectLines],
  );
  return (
    <PierreFile
      file={fileObj}
      selectedLines={selectedRange ?? null}
      options={options}
    />
  );
}

function StandaloneIcon({
  name,
  fallback,
  className = "size-4",
}: {
  name: string;
  fallback?: string;
  className?: string;
}) {
  const map = LucideIcons as unknown as Record<
    string,
    React.ComponentType<{ className?: string }>
  >;
  const Comp = map[name] ?? (fallback ? map[fallback] : undefined) ?? LucideIcons.Circle;
  return <Comp className={className} />;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function workspaceBasename(ws: string | null): string | null {
  if (!ws) return null;
  const trimmed = ws.replace(/\/+$/, "");
  const idx = trimmed.lastIndexOf("/");
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

function SessionPickerButton({
  sessions,
  currentSessionId,
  onSelect,
}: {
  sessions: SessionSummary[];
  currentSessionId: string;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => {
      const hay = [
        s.id,
        s.title,
        s.subtitle ?? "",
        s.agent ?? "",
        s.workspace ?? "",
        ...(s.tags ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [sessions, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      setQuery("");
    }
  }, [open]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "Escape" && open) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const handleSelect = (id: string) => {
    onSelect(id);
    setOpen(false);
  };

  const hasPendingElsewhere = sessions.some(
    (s) => s.id !== currentSessionId && s.pendingRequestCount > 0,
  );

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Switch scratchpad session"
        title={`Switch session (${sessions.length}) · ⌘K`}
        className={`relative inline-flex size-7 items-center justify-center rounded-md transition-colors ${
          open
            ? "bg-muted text-foreground"
            : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        }`}
      >
        <LucideIcons.Layers className="size-3.5" />
        {hasPendingElsewhere && (
          <span className="absolute right-1 top-1 size-1.5 rounded-full bg-amber-500" />
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-8 z-50 w-72 overflow-hidden rounded-lg border border-border bg-card text-xs text-card-foreground shadow-lg">
          <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-2">
            <LucideIcons.Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIdx((i) =>
                    filtered.length > 0 ? (i + 1) % filtered.length : 0,
                  );
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIdx((i) =>
                    filtered.length > 0
                      ? (i - 1 + filtered.length) % filtered.length
                      : 0,
                  );
                } else if (e.key === "Enter" && filtered[activeIdx]) {
                  e.preventDefault();
                  handleSelect(filtered[activeIdx].id);
                }
              }}
              placeholder="Switch session…"
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <kbd className="shrink-0 rounded border border-border bg-muted/60 px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
              ⌘K
            </kbd>
          </div>

          <div className="max-h-[60vh] overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <div className="px-2.5 py-4 text-center text-[11px] text-muted-foreground">
                {sessions.length === 0
                  ? "No sessions yet"
                  : "No matching sessions"}
              </div>
            ) : (
              filtered.map((s, idx) => {
                const isCurrent = s.id === currentSessionId;
                const isHighlighted = idx === activeIdx;
                const ws = workspaceBasename(s.workspace);
                const rel = formatRelativeTime(s.updatedAt);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => handleSelect(s.id)}
                    className={`flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors ${
                      isHighlighted ? "bg-muted" : "hover:bg-muted/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-foreground">
                        {s.title || s.id}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {s.pendingRequestCount > 0 && (
                          <span
                            className="size-1.5 rounded-full bg-amber-500"
                            title={`${s.pendingRequestCount} pending access request(s)`}
                          />
                        )}
                        {rel && (
                          <span className="text-[10px] text-muted-foreground">
                            {rel}
                          </span>
                        )}
                        {isCurrent && (
                          <LucideIcons.Check className="size-3 text-primary" />
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 truncate text-[10px] text-muted-foreground">
                      <span className="truncate font-mono">{s.id}</span>
                      {s.agent && (
                        <>
                          <span>·</span>
                          <span className="shrink-0">{s.agent}</span>
                        </>
                      )}
                      {ws && (
                        <>
                          <span>·</span>
                          <span className="truncate">{ws}</span>
                        </>
                      )}
                      <span>·</span>
                      <span className="shrink-0">
                        {s.blockCount} {s.blockCount === 1 ? "block" : "blocks"}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function readSessionFromLocation(): { id: string; explicit: boolean } {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("session")?.trim();
  return raw ? { id: raw, explicit: true } : { id: "default", explicit: false };
}

export function App() {
  const [toastMsg, setToastMsg] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [pendingRequests, setPendingRequests] = useState<SessionAccessRequest[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionState, setSessionState] = useState(readSessionFromLocation);
  const sessionId = sessionState.id;

  const selectSession = useCallback((nextId: string) => {
    setSessionState({ id: nextId, explicit: true });
    const url = new URL(window.location.href);
    url.searchParams.set("session", nextId);
    window.history.pushState(null, "", url.toString());
  }, []);

  useEffect(() => {
    const onPopState = () => setSessionState(readSessionFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const showToast = useCallback((kind: "ok" | "err", text: string) => {
    setToastMsg({ kind, text });
    setTimeout(() => setToastMsg(null), 2600);
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const list = await apiJson<SessionSummary[]>("/api/sessions");
      setSessions(list);
      setSessionState((cur) => {
        if (cur.explicit || list.length === 0) return cur;
        if (list.some((s) => s.id === cur.id)) return cur;
        return { id: list[0].id, explicit: false };
      });
    } catch {
      // ignore transient network errors
    }
  }, []);

  const refreshRequests = useCallback(async () => {
    try {
      const list = await apiJson<SessionAccessRequest[]>(
        `/api/sessions/${encodeURIComponent(sessionId)}/access-requests?status=pending`,
      );
      setPendingRequests(list);
    } catch {
      // ignore transient network errors
    }
  }, [sessionId]);

  useEffect(() => {
    void refreshSessions();
    const es = new EventSource("/api/events");
    es.addEventListener("update", () => {
      void refreshSessions();
    });
    return () => es.close();
  }, [refreshSessions]);

  useEffect(() => {
    void refreshRequests();
    const es = new EventSource(
      `/api/events?sessionId=${encodeURIComponent(sessionId)}`,
    );
    es.addEventListener("update", () => {
      void refreshRequests();
    });
    return () => es.close();
  }, [sessionId, refreshRequests]);

  const handleDecision = useCallback(
    async (req: SessionAccessRequest, decision: "approve" | "deny") => {
      try {
        await apiJson(
          `/api/sessions/${encodeURIComponent(sessionId)}/access-requests/${encodeURIComponent(req.id)}/${decision}`,
          { method: "POST" },
        );
        setPendingRequests((cur) => cur.filter((r) => r.id !== req.id));
        showToast(
          "ok",
          `${decision === "approve" ? "Approved" : "Denied"} ${req.access} access for ${req.requester}`,
        );
      } catch (err) {
        showToast(
          "err",
          err instanceof Error ? err.message : `Failed to ${decision} request`,
        );
      }
    },
    [sessionId, showToast],
  );

  const adapter = useMemo<ScratchpadAdapter>(() => {
    return {
      transport: createHttpTransport(),
      renderers: {
        Markdown: StandaloneMarkdown,
        Diff: StandaloneDiff,
        Code: StandaloneCode,
        Diagram: ScratchpadMermaid,
        PersonalNotes: PersonalNotesEditor,
        Icon: StandaloneIcon,
        codeTheme: { mode: "light", name: "github-light" },
      },
      onExportHtml: async (id, title, renderedDiagrams, options) => {
        const res = await fetch(`/api/doc/${encodeURIComponent(id)}/export`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Scratchpad-Role": "user",
          },
          body: JSON.stringify({
            renderedDiagrams: renderedDiagrams ?? {},
            ...(options?.pageId ? { pageId: options.pageId } : {}),
            ...(options?.blockId ? { blockId: options.blockId } : {}),
          }),
        });
        if (!res.ok) throw new Error("Export failed");
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = slugifyFilename(title);
        a.click();
        URL.revokeObjectURL(url);
        showToast("ok", `Exported ${slugifyFilename(title)}`);
      },
      onCopyText: async (text) => {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      },
      onToastSuccess: (msg) => showToast("ok", msg),
      onToastError: (msg, err) =>
        showToast(
          "err",
          err instanceof Error ? `${msg}: ${err.message}` : msg,
        ),
    };
  }, [showToast]);

  return (
    <ScratchpadAdapterProvider adapter={adapter}>
      <div className="relative flex h-screen w-screen flex-col overflow-hidden">
        {pendingRequests.length > 0 && (
          <div className="z-40 flex flex-col gap-1.5 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-foreground">
            {pendingRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-medium">{req.requester}</span>{" "}
                  requested{" "}
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-medium">
                    {req.access}
                  </span>{" "}
                  access to this scratchpad
                  {req.reason ? (
                    <span className="text-muted-foreground">
                      {" "}
                      — “{req.reason}”
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleDecision(req, "approve")}
                    className="rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground hover:opacity-90"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDecision(req, "deny")}
                    className="rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                  >
                    Deny
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-hidden">
          <ScratchpadView
            threadId={sessionId}
            headerActions={
              <SessionPickerButton
                sessions={sessions}
                currentSessionId={sessionId}
                onSelect={selectSession}
              />
            }
          />
        </div>
        {toastMsg && (
          <div
            className={`fixed bottom-4 right-4 z-50 rounded-md border px-3 py-2 text-xs shadow-lg ${
              toastMsg.kind === "err"
                ? "border-destructive bg-destructive text-destructive-foreground"
                : "border-border bg-card text-card-foreground"
            }`}
          >
            {toastMsg.text}
          </div>
        )}
      </div>
    </ScratchpadAdapterProvider>
  );
}
