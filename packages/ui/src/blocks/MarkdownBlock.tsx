import { useRef, useState } from "react";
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

interface MarkdownBlockProps {
  block: MarkdownBlockData;
  editMode?: boolean;
  onSaveContent?: (content: string) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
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
  const [selectedQuote, setSelectedQuote] = useState<string | null>(null);
  const [draft, setDraft] = useState(block.content);
  const containerRef = useRef<HTMLDivElement>(null);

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
    if (!sel || sel.isCollapsed || !containerRef.current) {
      setSelectedQuote(null);
      return;
    }
    const anchorNode = sel.anchorNode;
    if (!anchorNode || !containerRef.current.contains(anchorNode)) {
      setSelectedQuote(null);
      return;
    }
    const text = sel.toString().trim();
    if (text.length >= 2) {
      setSelectedQuote(text.slice(0, 500));
    } else {
      setSelectedQuote(null);
    }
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
          {selectedQuote && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/5 px-2 py-1 text-xs">
              <span className="truncate text-muted-foreground">
                “{selectedQuote.slice(0, 80)}
                {selectedQuote.length > 80 ? "…" : ""}”
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                onClick={() => {
                  onAnnotate({ kind: "quote", quote: selectedQuote });
                  setSelectedQuote(null);
                  window.getSelection()?.removeAllRanges();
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
