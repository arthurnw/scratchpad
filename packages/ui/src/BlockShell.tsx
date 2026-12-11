import { useState, type ReactNode } from "react";
import { Button } from "./primitives.tsx";
import { Icon } from "./primitives.tsx";
import { blockLabel } from "@arthurnw/scratchpad-core/format";
import type {
  AnnotationAnchor,
  ScratchpadAnnotation,
  ScratchpadBlock,
} from "@arthurnw/scratchpad-core/schema";
import { AnnotationThread } from "./AnnotationThread";

export type AnnotationDisplayMode = "sidebar" | "inline" | "popover";

interface BlockShellProps {
  threadId: string;
  block: ScratchpadBlock;
  annotations: ScratchpadAnnotation[];
  showResolved: boolean;
  annotationMode: AnnotationDisplayMode;
  onStartAnnotate: (
    anchor?: AnnotationAnchor,
    point?: { x: number; y: number },
  ) => void;
  onOpenSidebar?: () => void;
  onResolveAnnotation: (annotationId: string, resolved: boolean) => void;
  onDeleteAnnotation: (annotationId: string) => void;
  onReplyAnnotation: (
    annotationId: string,
    body: string,
    images?: string[],
  ) => Promise<void>;
  headerActions?: ReactNode;
  flushBody?: boolean;
  variant?: "card" | "compact";
  /** True when the block renders its own Note button in its internal toolbar */
  hasInternalNoteButton?: boolean;
  /** Briefly highlights the block when the agent just updated it */
  justUpdated?: boolean;
  children: ReactNode;
}

export function BlockShell({
  threadId,
  block,
  annotations,
  showResolved,
  annotationMode,
  onStartAnnotate,
  onOpenSidebar,
  onResolveAnnotation,
  onDeleteAnnotation,
  onReplyAnnotation,
  headerActions,
  flushBody = false,
  variant = "card",
  hasInternalNoteButton = false,
  justUpdated = false,
  children,
}: BlockShellProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);

  const unresolvedCount = annotations.filter((a) => !a.resolved).length;
  const scopeLabel = blockLabel(block, block.id);

  const badgeButton =
    unresolvedCount > 0 ? (
      <button
        type="button"
        onClick={() => {
          if (annotationMode === "popover") {
            setPopoverOpen((v) => !v);
          } else if (annotationMode === "sidebar") {
            onOpenSidebar?.();
          }
        }}
        className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary transition hover:bg-primary/25"
        title={
          annotationMode === "popover"
            ? "Toggle notes popover"
            : annotationMode === "sidebar"
              ? "Show in notes sidebar"
              : `${unresolvedCount} open note(s)`
        }
      >
        <Icon name="MessageSquare" className="size-2.5" />
        {unresolvedCount}
      </button>
    ) : null;

  const popoverOverlay =
    annotationMode === "popover" && popoverOpen ? (
      <div className="relative z-20 mt-1.5">
        <div className="rounded-lg border border-border bg-card shadow-lg">
          <div className="flex items-center justify-between border-b border-border/50 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
            <span>Notes on {scopeLabel}</span>
            <button
              type="button"
              onClick={() => setPopoverOpen(false)}
              className="hover:text-foreground"
            >
              <Icon name="X" className="size-3" />
            </button>
          </div>
          <div className="p-2">
            <AnnotationThread
              threadId={threadId}
              scopeLabel={scopeLabel}
              annotations={annotations}
              showResolved={showResolved}
              onResolve={onResolveAnnotation}
              onDelete={onDeleteAnnotation}
              onReply={onReplyAnnotation}
            />
          </div>
        </div>
      </div>
    ) : null;

  if (variant === "compact") {
    const showTopRow = Boolean(
      block.title || unresolvedCount > 0 || headerActions,
    );

    return (
      <section
        data-scratchpad-block={block.id}
        className={`group/block relative rounded-lg transition-shadow ${
          justUpdated ? "scratchpad-block-updated" : ""
        }`}
      >
        {showTopRow && (
          <div className="mb-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {block.title && (
                <h3 className="truncate text-xs font-semibold text-foreground">
                  {block.title}
                </h3>
              )}
              {badgeButton}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {headerActions}
              {!hasInternalNoteButton && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-5 gap-1 px-1.5 text-[11px] text-muted-foreground opacity-60 transition-opacity hover:text-foreground group-hover/block:opacity-100"
                  aria-label="Add note to this block"
                  onClick={(e) =>
                    onStartAnnotate(
                      { kind: "block" },
                      { x: e.clientX, y: e.clientY },
                    )
                  }
                >
                  <Icon name="MessageSquarePlus" className="size-3" />
                  <span>Note</span>
                </Button>
              )}
            </div>
          </div>
        )}

        <div
          className={
            flushBody
              ? "overflow-hidden rounded-md border border-border/60 bg-card"
              : ""
          }
        >
          {children}
        </div>

        {!showTopRow && !hasInternalNoteButton && (
          <div className="mt-1 flex justify-end opacity-0 transition-opacity group-hover/block:opacity-100 focus-within:opacity-100">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-5 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
              aria-label={`Add note to ${scopeLabel}`}
              onClick={(e) =>
                onStartAnnotate(
                  { kind: "block" },
                  { x: e.clientX, y: e.clientY },
                )
              }
            >
              <Icon name="MessageSquarePlus" className="size-3" />
              <span>Note</span>
            </Button>
          </div>
        )}

        {popoverOverlay}

        {annotationMode === "inline" && (
          <AnnotationThread
            threadId={threadId}
            scopeLabel={scopeLabel}
            annotations={annotations}
            showResolved={showResolved}
            onResolve={onResolveAnnotation}
            onDelete={onDeleteAnnotation}
            onReply={onReplyAnnotation}
          />
        )}
      </section>
    );
  }

  return (
    <section
      data-scratchpad-block={block.id}
      className={`group/block overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-2xs transition-shadow ${
        justUpdated ? "scratchpad-block-updated" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {block.title ? (
            <h3 className="truncate text-xs font-semibold text-foreground">
              {block.title}
            </h3>
          ) : (
            <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {block.type}
            </span>
          )}
          {badgeButton}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {headerActions}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground opacity-60 transition-opacity hover:text-foreground group-hover/block:opacity-100"
            aria-label="Add note to this block"
            onClick={(e) =>
              onStartAnnotate(
                { kind: "block" },
                { x: e.clientX, y: e.clientY },
              )
            }
          >
            <Icon name="MessageSquarePlus" className="size-3" />
            <span className="hidden sm:inline">Note</span>
          </Button>
        </div>
      </div>

      <div className={flushBody ? "" : "p-3"}>{children}</div>

      {popoverOverlay && <div className="px-3 pb-2">{popoverOverlay}</div>}

      {annotationMode === "inline" && (
        <div className="px-3 pb-2">
          <AnnotationThread
            threadId={threadId}
            scopeLabel={scopeLabel}
            annotations={annotations}
            showResolved={showResolved}
            onResolve={onResolveAnnotation}
            onDelete={onDeleteAnnotation}
            onReply={onReplyAnnotation}
          />
        </div>
      )}
    </section>
  );
}
