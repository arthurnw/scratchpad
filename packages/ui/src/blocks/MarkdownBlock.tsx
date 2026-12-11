import { useEffect, useRef, useState } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button, Icon } from "../primitives.tsx";
import type { AnnotationAnchor, ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";

type MarkdownBlockData = Extract<ScratchpadBlock, { type: "markdown" }>;

const TONE_CLASSES: Record<NonNullable<MarkdownBlockData["tone"]>, string> = {
  default: "",
  info: "border-l-2 border-primary/60 bg-primary/5 pl-3 py-1 rounded-r",
  success: "border-l-2 border-emerald-500/60 bg-emerald-500/5 pl-3 py-1 rounded-r",
  warning: "border-l-2 border-amber-500/60 bg-amber-500/5 pl-3 py-1 rounded-r",
  danger: "border-l-2 border-destructive/60 bg-destructive/5 pl-3 py-1 rounded-r",
};

interface SelectionPopup {
  quote: string;
  x: number;
  yTop: number;
  yBottom: number;
}

interface MarkdownBlockProps {
  block: MarkdownBlockData;
  editMode?: boolean;
  onSaveContent?: (content: string) => void;
  onAnnotate: (
    anchor: AnnotationAnchor,
    point?: { x: number; y: number },
  ) => void;
}

export function MarkdownBlock({
  block,
  editMode = false,
  onSaveContent,
  onAnnotate,
}: MarkdownBlockProps) {
  const { renderers } = useScratchpadAdapter();
  const Markdown = renderers.Markdown;
  const [collapsed, setCollapsed] = useState(Boolean(block.collapsed));
  const [selectionPopup, setSelectionPopup] = useState<SelectionPopup | null>(
    null,
  );
  const [draft, setDraft] = useState(block.content);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selectionPopup) return;
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !containerRef.current) {
        setSelectionPopup(null);
        return;
      }
      if (!sel.anchorNode || !containerRef.current.contains(sel.anchorNode)) {
        setSelectionPopup(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectionPopup(null);
    };
    const onScroll = () => setSelectionPopup(null);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [selectionPopup]);

  if (editMode && onSaveContent) {
    return (
      <div className="space-y-1.5">
        <textarea
          rows={Math.max(3, Math.min(12, draft.split("\n").length + 1))}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              if (draft !== block.content) onSaveContent(draft);
            }
          }}
          className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />
        <div className="flex justify-end gap-1.5">
          {draft !== block.content && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => setDraft(block.content)}
              >
                Reset
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-6 px-2.5 text-xs"
                onClick={() => onSaveContent(draft)}
              >
                Save markdown
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }

  function captureSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !containerRef.current) {
      setSelectionPopup(null);
      return;
    }
    const anchorNode = sel.anchorNode;
    if (!anchorNode || !containerRef.current.contains(anchorNode)) {
      setSelectionPopup(null);
      return;
    }
    const text = sel.toString().trim();
    if (text.length < 2) {
      setSelectionPopup(null);
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSelectionPopup(null);
      return;
    }
    setSelectionPopup({
      quote: text.slice(0, 500),
      x: rect.left + rect.width / 2,
      yTop: rect.top,
      yBottom: rect.bottom,
    });
  }

  return (
    <div className="space-y-2">
      {block.collapsible && (
        <button
          type="button"
          className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setCollapsed((v) => !v)}
        >
          <Icon
            name={collapsed ? "ChevronRight" : "ChevronDown"}
            className="size-3.5"
          />
          {collapsed ? "Show section" : "Hide section"}
        </button>
      )}

      {!collapsed && (
        <div
          ref={containerRef}
          onMouseUp={captureSelection}
          onKeyUp={captureSelection}
          className={`relative text-sm ${TONE_CLASSES[block.tone ?? "default"]}`}
        >
          {selectionPopup && (
            <div
              style={{
                position: "fixed",
                left: Math.max(
                  12,
                  Math.min(
                    (typeof window !== "undefined" ? window.innerWidth : 1200) - 180,
                    selectionPopup.x - 72,
                  ),
                ),
                top:
                  selectionPopup.yTop >= 48
                    ? selectionPopup.yTop - 38
                    : selectionPopup.yBottom + 8,
                zIndex: 45,
              }}
              className="flex items-center gap-1.5 rounded-md border border-primary/50 bg-card px-1.5 py-1 text-xs shadow-lg"
            >
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const popup = selectionPopup;
                  setSelectionPopup(null);
                  window.getSelection()?.removeAllRanges();
                  onAnnotate(
                    { kind: "quote", quote: popup.quote },
                    { x: popup.x, y: popup.yBottom },
                  );
                }}
              >
                <Icon name="MessageSquarePlus" className="size-3" />
                Annotate quote
              </Button>
            </div>
          )}
          <Markdown content={block.content} />
        </div>
      )}
    </div>
  );
}
