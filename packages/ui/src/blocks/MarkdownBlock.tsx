import { useEffect, useRef, useState } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button, Icon } from "../primitives.tsx";
import { sanitizeMarkdownHtml } from "../sanitize.ts";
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
  autoFocus?: boolean;
  onSaveContent?: (content: string) => void;
  onAnnotate: (
    anchor: AnnotationAnchor,
    point?: { x: number; y: number },
  ) => void;
}

export function MarkdownBlock({
  block,
  editMode = false,
  autoFocus = false,
  onSaveContent,
  onAnnotate,
}: MarkdownBlockProps) {
  const { renderers } = useScratchpadAdapter();
  const Markdown = renderers.Markdown;
  const [selectionPopup, setSelectionPopup] = useState<SelectionPopup | null>(
    null,
  );
  const [draft, setDraft] = useState(block.content);
  const [isEmptyRich, setIsEmptyRich] = useState(
    () => block.content.replace(/<[^>]+>/g, "").trim().length === 0,
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const editableRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraft(block.content);
    setIsEmptyRich(block.content.replace(/<[^>]+>/g, "").trim().length === 0);
    if (
      block.frameless &&
      editableRef.current &&
      document.activeElement !== editableRef.current
    ) {
      editableRef.current.innerHTML = sanitizeMarkdownHtml(block.content);
    }
  }, [block.content, block.frameless]);

  useEffect(() => {
    if (block.frameless && editMode && autoFocus && editableRef.current) {
      editableRef.current.focus();
    }
  }, [block.frameless, editMode, autoFocus]);

  useEffect(() => {
    if (block.frameless && editMode && editableRef.current) {
      editableRef.current.innerHTML = sanitizeMarkdownHtml(block.content);
    }
    // Only seed innerHTML when entering edit mode for frameless rich text
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block.frameless, editMode]);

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

  if (editMode && onSaveContent && block.frameless) {
    const commitRichHtml = () => {
      if (!editableRef.current) return;
      const sanitized = sanitizeMarkdownHtml(editableRef.current.innerHTML).trim();
      const plain = sanitized.replace(/<[^>]+>/g, "").trim();
      const next = plain.length === 0 ? "" : sanitized;
      if (next !== block.content) {
        onSaveContent(next);
      }
    };

    return (
      <div className="relative">
        {isEmptyRich && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-1 top-1 text-sm text-muted-foreground/60"
          >
            Type text…
          </div>
        )}
        <div
          ref={editableRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Plain text editor"
          onInput={(e) => {
            const text = e.currentTarget.textContent ?? "";
            setIsEmptyRich(text.trim().length === 0);
          }}
          onBlur={commitRichHtml}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              commitRichHtml();
              e.currentTarget.blur();
            }
          }}
          className="min-h-7 rounded-md px-1 py-1 text-sm leading-relaxed text-foreground outline-none transition-colors focus:bg-muted/25 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_mark]:rounded [&_mark]:bg-amber-300/45 [&_mark]:px-0.5"
        />
      </div>
    );
  }

  if (editMode && onSaveContent) {
    return (
      <div className="space-y-1.5">
        <textarea
          autoFocus={autoFocus}
          data-scratchpad-markdown-editor="true"
          rows={Math.max(3, Math.min(12, draft.split("\n").length + 1))}
          value={draft}
          placeholder="Write markdown…"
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
    <div
      ref={containerRef}
      onMouseUp={captureSelection}
      onKeyUp={captureSelection}
      className={`relative text-sm ${TONE_CLASSES[block.tone ?? "default"]}`}
    >
      {selectionPopup && (
        <button
          type="button"
          style={{
            position: "fixed",
            left: Math.max(
              12,
              Math.min(
                (typeof window !== "undefined" ? window.innerWidth : 1200) - 160,
                selectionPopup.x - 64,
              ),
            ),
            top:
              selectionPopup.yTop >= 44
                ? selectionPopup.yTop - 34
                : selectionPopup.yBottom + 8,
            zIndex: 45,
          }}
          className="inline-flex items-center gap-1.5 rounded-full bg-foreground px-2.5 py-1 text-[11px] font-medium text-background shadow-md transition-opacity hover:opacity-90"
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
          Add note
        </button>
      )}
      {block.frameless ? (
        block.content.trim().length > 0 ? (
          <div
            className="px-1 py-0.5 text-sm leading-relaxed text-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_mark]:rounded [&_mark]:bg-amber-300/45 [&_mark]:px-0.5"
            dangerouslySetInnerHTML={{
              __html: sanitizeMarkdownHtml(block.content),
            }}
          />
        ) : (
          <p className="px-1 py-0.5 text-xs italic text-muted-foreground">
            Empty text block.
          </p>
        )
      ) : block.content.trim().length > 0 ? (
        <Markdown content={block.content} />
      ) : (
        <p className="py-0.5 text-xs italic text-muted-foreground">
          Empty markdown block.
        </p>
      )}
    </div>
  );
}
