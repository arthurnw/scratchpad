import type { ScratchpadExportSnapshot } from "@arthurnw/scratchpad-core/export";
import {
  applyChoicePatch,
  mapAllBlocks,
  type ScratchpadDocument,
  type ScratchpadPrefs,
} from "@arthurnw/scratchpad-core/schema";
import {
  ScratchpadAdapterProvider,
  ScratchpadView,
  sanitizeMarkdownHtml,
  sanitizeSvg,
  type ScratchpadAdapter,
  type ScratchpadTransport,
} from "@arthurnw/scratchpad-ui";
import * as LucideIcons from "lucide-react";
import { marked } from "marked";
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";

function readEmbeddedSnapshot(): ScratchpadExportSnapshot | null {
  const el = document.getElementById("__SCRATCHPAD_SNAPSHOT__");
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as ScratchpadExportSnapshot;
  } catch {
    return null;
  }
}

function ExportMarkdown({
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
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

function ExportCode({
  content,
  baseLine,
}: {
  content: string;
  path: string;
  baseLine: number;
  themeMode: "light" | "dark";
}) {
  const lines = content.split(/\r?\n/);
  return (
    <pre className="m-0 overflow-x-auto bg-background/60 p-2 font-mono text-xs leading-5 text-foreground">
      {lines.map((line, i) => (
        <div key={i} className="flex gap-3">
          <span className="w-8 shrink-0 select-none text-right tabular-nums text-muted-foreground/60">
            {baseLine + i}
          </span>
          <span className="whitespace-pre">{line || " "}</span>
        </div>
      ))}
    </pre>
  );
}

function ExportDiff({ patch }: { patch: string; path: string }) {
  const lines = patch.split(/\r?\n/);
  return (
    <pre className="m-0 overflow-x-auto bg-background/60 p-2 font-mono text-xs leading-5">
      {lines.map((line, i) => {
        const cls = line.startsWith("+")
          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
          : line.startsWith("-")
            ? "bg-destructive/15 text-destructive"
            : line.startsWith("@@")
              ? "text-primary"
              : "text-foreground";
        return (
          <div key={i} className={`whitespace-pre px-1 ${cls}`}>
            {line || " "}
          </div>
        );
      })}
    </pre>
  );
}

function ExportIcon({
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
  const Comp =
    map[name] ?? (fallback ? map[fallback] : undefined) ?? LucideIcons.Circle;
  return <Comp className={className} />;
}

function createInMemoryTransport(
  snapshot: ScratchpadExportSnapshot,
): ScratchpadTransport {
  let doc: ScratchpadDocument = structuredClone(snapshot.doc);
  let prefs: ScratchpadPrefs = structuredClone(snapshot.prefs);

  const touch = () => {
    doc = { ...doc, revision: doc.revision + 1, updatedAt: new Date().toISOString() };
    return structuredClone(doc);
  };

  return {
    get: async () => structuredClone(doc),
    upsertBlock: async (_id, input) => {
      const idx = doc.blocks.findIndex((b) => b.id === input.block.id);
      if (idx >= 0) {
        doc.blocks[idx] = structuredClone(input.block);
      } else if (input.afterBlockId) {
        const afterIdx = doc.blocks.findIndex((b) => b.id === input.afterBlockId);
        if (afterIdx >= 0) {
          doc.blocks.splice(afterIdx + 1, 0, structuredClone(input.block));
        } else {
          doc.blocks.push(structuredClone(input.block));
        }
      } else if (input.position === "start") {
        doc.blocks.unshift(structuredClone(input.block));
      } else {
        doc.blocks.push(structuredClone(input.block));
      }
      if (input.pageId && doc.pages) {
        const page = doc.pages.find((p) => p.id === input.pageId);
        if (page && !page.blockIds.includes(input.block.id)) {
          if (input.afterBlockId) {
            const pageAfterIdx = page.blockIds.indexOf(input.afterBlockId);
            if (pageAfterIdx >= 0) {
              page.blockIds.splice(pageAfterIdx + 1, 0, input.block.id);
            } else {
              page.blockIds.push(input.block.id);
            }
          } else if (input.position === "start") {
            page.blockIds.unshift(input.block.id);
          } else {
            page.blockIds.push(input.block.id);
          }
        }
      }
      return touch();
    },
    removeBlock: async (_id, blockId) => {
      doc.blocks = doc.blocks.filter((b) => b.id !== blockId);
      if (doc.pages) {
        doc.pages = doc.pages
          .map((p) => ({
            ...p,
            blockIds: p.blockIds.filter((id) => id !== blockId),
          }))
          .filter((p) => p.blockIds.length > 0 || (p.layout && p.layout.trim().length > 0));
      }
      return touch();
    },
    reorderBlocks: async (_id, blockIds, pageId) => {
      if (pageId && doc.pages) {
        const page = doc.pages.find((p) => p.id === pageId);
        if (page) {
          const present = new Set(page.blockIds);
          const ordered = blockIds.filter((id) => present.has(id));
          for (const id of page.blockIds) {
            if (!ordered.includes(id)) ordered.push(id);
          }
          page.blockIds = ordered;
        }
      } else {
        const byId = new Map(doc.blocks.map((b) => [b.id, b]));
        const ordered = blockIds
          .map((id) => byId.get(id))
          .filter((b): b is ScratchpadDocument["blocks"][number] => Boolean(b));
        for (const b of doc.blocks) {
          if (!ordered.some((o) => o.id === b.id)) ordered.push(b);
        }
        doc.blocks = ordered;
      }
      return touch();
    },
    toggleChecklistItem: async (_id, blockId, itemId, status) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) =>
        b.id === blockId && b.type === "checklist"
          ? {
              ...b,
              items: b.items.map((it) =>
                it.id === itemId ? { ...it, status } : it,
              ),
            }
          : b,
      );
      return touch();
    },
    editChecklist: async (_id, blockId, action) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) => {
        if (b.id !== blockId || b.type !== "checklist") return b;
        if (action.kind === "add") {
          return {
            ...b,
            items: [
              ...b.items,
              {
                id: `item_${Math.random().toString(36).slice(2, 8)}`,
                title: action.title,
                status: "todo" as const,
              },
            ],
          };
        }
        if (action.kind === "remove") {
          return { ...b, items: b.items.filter((i) => i.id !== action.itemId) };
        }
        if (action.kind === "reorder") {
          const map = new Map(b.items.map((i) => [i.id, i]));
          return {
            ...b,
            items: action.itemIds
              .map((id) => map.get(id))
              .filter((x): x is (typeof b.items)[number] => Boolean(x)),
          };
        }
        return {
          ...b,
          items: b.items.map((i) =>
            i.id === action.itemId ? { ...i, title: action.title } : i,
          ),
        };
      });
      return touch();
    },
    updateMarkdown: async (_id, blockId, content) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) =>
        b.id === blockId && b.type === "markdown" ? { ...b, content } : b,
      );
      return touch();
    },
    updateTableCell: async (_id, blockId, rowIndex, colKey, value) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) =>
        b.id === blockId && b.type === "table"
          ? {
              ...b,
              rows: b.rows.map((r, i) =>
                i === rowIndex ? { ...r, [colKey]: value } : r,
              ),
            }
          : b,
      );
      return touch();
    },
    editTableRows: async (_id, blockId, action) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) => {
        if (b.id !== blockId || b.type !== "table") return b;
        if (action.kind === "add") {
          const empty: Record<string, string> = {};
          for (const c of b.columns) empty[c.key] = "";
          return { ...b, rows: [...b.rows, empty] };
        }
        return { ...b, rows: b.rows.filter((_, i) => i !== action.rowIndex) };
      });
      return touch();
    },
    updateDecision: async (_id, blockId, patch) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) => {
        if (b.id !== blockId || b.type !== "decision") return b;
        return {
          ...b,
          criteria: patch.weights
            ? b.criteria.map((c) => ({
                ...c,
                weight: patch.weights?.[c.id] ?? c.weight,
              }))
            : b.criteria,
          ...(patch.selectedOptionId !== undefined
            ? { selectedOptionId: patch.selectedOptionId }
            : {}),
        };
      });
      return touch();
    },
    updateChoice: async (_id, blockId, questionId, patch) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) => {
        if (b.id !== blockId || b.type !== "choices") return b;
        return {
          ...b,
          questions: b.questions.map((q) =>
            q.id === questionId ? applyChoicePatch(q, patch) : q,
          ),
        };
      });
      return touch();
    },
    updateInputs: async (_id, blockId, values) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) =>
        b.id === blockId && b.type === "inputs"
          ? { ...b, values: { ...(b.values ?? {}), ...values } }
          : b,
      );
      return touch();
    },
    moveBoardCard: async (_id, blockId, cardId, targetColumnId, targetIndex) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) => {
        if (b.id !== blockId || b.type !== "board") return b;
        let moving: (typeof b.columns)[number]["cards"][number] | null = null;
        const stripped = b.columns.map((c) => {
          const found = c.cards.find((x) => x.id === cardId);
          if (found) moving = found;
          return { ...c, cards: c.cards.filter((x) => x.id !== cardId) };
        });
        if (!moving) return b;
        const card = moving;
        return {
          ...b,
          columns: stripped.map((c) => {
            if (c.id !== targetColumnId) return c;
            const cards = [...c.cards];
            cards.splice(targetIndex ?? cards.length, 0, card);
            return { ...c, cards };
          }),
        };
      });
      return touch();
    },
    updateAcceptanceStatus: async (_id, blockId, itemId, status) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) =>
        b.id === blockId && b.type === "acceptance"
          ? {
              ...b,
              items: b.items.map((i) => (i.id === itemId ? { ...i, status } : i)),
            }
          : b,
      );
      return touch();
    },
    selectVariant: async (_id, blockId, selectedId) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) =>
        b.id === blockId && b.type === "variants" ? { ...b, selectedId } : b,
      );
      return touch();
    },
    updateHtmlState: async (_id, blockId, state) => {
      doc.blocks = mapAllBlocks(doc.blocks, (b) =>
        b.id === blockId && b.type === "html"
          ? { ...b, state: { ...(b.state ?? {}), ...state } }
          : b,
      );
      return touch();
    },
    updateLayout: async (_id, layout) => {
      doc.layout = layout;
      return touch();
    },
    addAnnotation: async (_id, blockId, body, anchor, images) => {
      doc.annotations = [
        ...doc.annotations,
        {
          id: `note_${Math.random().toString(36).slice(2, 8)}`,
          blockId,
          body,
          anchor,
          images,
          author: "user",
          resolved: false,
          replies: [],
          createdAt: new Date().toISOString(),
        },
      ];
      return touch();
    },
    updateAnnotation: async (_id, annotationId, patch) => {
      const now = new Date().toISOString();
      doc.annotations = doc.annotations.map((a) => {
        if (a.id !== annotationId) return a;
        const next = {
          ...a,
          ...(patch.body !== undefined ? { body: patch.body } : {}),
          updatedAt: now,
        };
        if (patch.images !== undefined) {
          if (patch.images.length > 0) next.images = patch.images;
          else delete next.images;
        }
        return next;
      });
      return touch();
    },
    updateAnnotationReply: async (_id, annotationId, replyId, patch) => {
      const now = new Date().toISOString();
      doc.annotations = doc.annotations.map((a) => {
        if (a.id !== annotationId) return a;
        return {
          ...a,
          replies: (a.replies ?? []).map((r) => {
            if (r.id !== replyId) return r;
            const next = {
              ...r,
              ...(patch.body !== undefined ? { body: patch.body } : {}),
              updatedAt: now,
            };
            if (patch.images !== undefined) {
              if (patch.images.length > 0) next.images = patch.images;
              else delete next.images;
            }
            return next;
          }),
        };
      });
      return touch();
    },
    resolveAnnotation: async (_id, annotationId, resolved) => {
      doc.annotations = doc.annotations.map((a) =>
        a.id === annotationId ? { ...a, resolved } : a,
      );
      return touch();
    },
    deleteAnnotation: async (_id, annotationId) => {
      doc.annotations = doc.annotations.filter((a) => a.id !== annotationId);
      return touch();
    },
    replyAnnotation: async (_id, annotationId, body, images) => {
      doc.annotations = doc.annotations.map((a) =>
        a.id === annotationId
          ? {
              ...a,
              resolved: false,
              replies: [
                ...(a.replies ?? []),
                {
                  id: `rep_${Math.random().toString(36).slice(2, 8)}`,
                  author: "user",
                  body,
                  images,
                  createdAt: new Date().toISOString(),
                },
              ],
            }
          : a,
      );
      return touch();
    },
    uploadNoteImage: async (_id, dataUrl) => ({ path: dataUrl }),
    clearPendingEdits: async () => structuredClone(doc),
    clear: async () => ({ ok: true as const }),
    loadSnippet: async (_id, p) => ({ content: "", path: p, startLine: 1 }),
    listRevisions: async () => [],
    restoreRevision: async () => structuredClone(doc),
    addTask: async (_id, input) => {
      doc.tasks = [
        ...(doc.tasks ?? []),
        {
          id: input.id ?? `task_${Math.random().toString(36).slice(2, 8)}`,
          title: input.title,
          status: input.status ?? "todo",
          ...(input.detail ? { detail: input.detail } : {}),
          ...(input.tag ? { tag: input.tag } : {}),
        },
      ];
      return touch();
    },
    updateTask: async (_id, taskId, patch) => {
      doc.tasks = (doc.tasks ?? []).map((t) =>
        t.id === taskId
          ? {
              ...t,
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(patch.status !== undefined ? { status: patch.status } : {}),
              ...(patch.column !== undefined
                ? patch.column
                  ? { column: patch.column }
                  : {}
                : {}),
            }
          : t,
      );
      return touch();
    },
    removeTask: async (_id, taskId) => {
      doc.tasks = (doc.tasks ?? []).filter((t) => t.id !== taskId);
      return touch();
    },
    reorderTasks: async (_id, taskIds) => {
      const map = new Map((doc.tasks ?? []).map((t) => [t.id, t]));
      doc.tasks = taskIds
        .map((id) => map.get(id))
        .filter((x): x is (typeof doc.tasks)[number] => Boolean(x));
      return touch();
    },
    getPrefs: async () => structuredClone(prefs),
    updatePrefs: async (patch) => {
      prefs = {
        ...prefs,
        ...patch,
        fonts: { ...prefs.fonts, ...(patch.fonts ?? {}) },
      };
      return structuredClone(prefs);
    },
    subscribe: () => () => undefined,
    resolveImageUrl: (_id, src) => src,
    resolveNoteImageUrl: (relPath) =>
      snapshot.noteImages[relPath] ?? relPath,
  };
}

function ExportApp({ snapshot }: { snapshot: ScratchpadExportSnapshot }) {
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const adapter = useMemo<ScratchpadAdapter>(() => {
    const show = (msg: string) => {
      setToastMsg(msg);
      setTimeout(() => setToastMsg(null), 2400);
    };
    return {
      transport: createInMemoryTransport(snapshot),
      renderers: {
        Markdown: ExportMarkdown,
        Diff: ExportDiff,
        Code: ExportCode,
        Diagram: ({ blockId, source }) => {
          const rawSvg = snapshot.renderedDiagrams?.[blockId];
          const preRendered = rawSvg ? sanitizeSvg(rawSvg) : "";
          if (preRendered) {
            return (
              <div
                className="flex justify-center overflow-x-auto [&_svg]:max-w-full [&_svg]:h-auto"
                dangerouslySetInnerHTML={{ __html: preRendered }}
              />
            );
          }
          return (
            <pre className="m-0 overflow-x-auto rounded bg-muted/40 p-2 font-mono text-xs text-muted-foreground">
              {source}
            </pre>
          );
        },
        Icon: ExportIcon,
        codeTheme: { mode: "light", name: "github-light" },
      },
      onCopyText: async (text) => {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      },
      onToastSuccess: show,
      onToastError: (msg) => show(msg),
    };
  }, [snapshot]);

  return (
    <ScratchpadAdapterProvider adapter={adapter}>
      <div className="relative h-screen w-screen overflow-hidden">
        <ScratchpadView threadId={snapshot.doc.threadId} />
        {toastMsg && (
          <div className="fixed bottom-4 right-4 z-50 rounded-md border border-border bg-card px-3 py-2 text-xs text-card-foreground shadow-lg">
            {toastMsg}
          </div>
        )}
      </div>
    </ScratchpadAdapterProvider>
  );
}

const root = document.getElementById("root");
const snapshot = readEmbeddedSnapshot();
if (root && snapshot) {
  createRoot(root).render(<ExportApp snapshot={snapshot} />);
} else if (root) {
  root.textContent = "No embedded Scratchpad snapshot found.";
}
