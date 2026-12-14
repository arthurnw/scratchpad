import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./primitives.tsx";
import { Icon } from "./primitives.tsx";
import { blockLabel } from "@arthurnw/scratchpad-core/format";
import type {
  AnnotationAnchor,
  ScratchpadAnnotation,
  ScratchpadBlock,
} from "@arthurnw/scratchpad-core/schema";
import { AnnotationThread } from "./AnnotationThread";
import {
  RectAnnotationsLayer,
  type DraftRectPreview,
} from "./RectAnnotationsLayer.tsx";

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
  onEditAnnotation?: (
    annotationId: string,
    body: string,
    images?: string[],
  ) => Promise<void>;
  onEditReply?: (
    annotationId: string,
    replyId: string,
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
  /** Optional global badge label map (A, B, C...) for rect annotations */
  rectBadgeLabels?: Map<string, string>;
  /** Draft rect currently being composed on this block */
  draftRect?: DraftRectPreview | null;
  /** Hide spatial rect overlays (e.g. in present mode) */
  hideRectOverlays?: boolean;
  /** When true and onRenameTitle is set, clicking the title edits it inline */
  editMode?: boolean;
  onRenameTitle?: (title: string) => void;
  onToggleWidth?: () => void;
  onRemoveBlock?: () => void;
  /** Drag-to-reorder support */
  draggableBlock?: boolean;
  isDragging?: boolean;
  onDragStartBlock?: (e: React.DragEvent<HTMLElement>) => void;
  onDragEndBlock?: () => void;
  children: ReactNode;
}

function DragGripSvg({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <circle cx="5.5" cy="3.5" r="1.2" />
      <circle cx="10.5" cy="3.5" r="1.2" />
      <circle cx="5.5" cy="8" r="1.2" />
      <circle cx="10.5" cy="8" r="1.2" />
      <circle cx="5.5" cy="12.5" r="1.2" />
      <circle cx="10.5" cy="12.5" r="1.2" />
    </svg>
  );
}

function WidthToggleSvg({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="3" width="5" height="10" rx="1.2" />
      <rect x="9" y="3" width="5" height="10" rx="1.2" />
    </svg>
  );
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
  onEditAnnotation,
  onEditReply,
  headerActions,
  flushBody = false,
  variant = "card",
  hasInternalNoteButton = false,
  justUpdated = false,
  rectBadgeLabels,
  draftRect,
  hideRectOverlays = false,
  editMode = false,
  onRenameTitle,
  onToggleWidth,
  onRemoveBlock,
  draggableBlock = false,
  isDragging = false,
  onDragStartBlock,
  onDragEndBlock,
  children,
}: BlockShellProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ left: number; top: number } | null>(
    null,
  );
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(block.title ?? "");
  const isCollapsible = Boolean(block.collapsible || block.collapsed);
  const [collapsed, setCollapsed] = useState(Boolean(block.collapsed));
  const badgeRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCollapsed(Boolean(block.collapsed));
  }, [block.collapsed]);

  useEffect(() => {
    setTitleDraft(block.title ?? "");
  }, [block.title]);

  useEffect(() => {
    if (!editMode) setEditingTitle(false);
  }, [editMode]);

  function commitTitle() {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (onRenameTitle && trimmed !== (block.title ?? "")) {
      onRenameTitle(trimmed);
    }
  }

  function renderEditableTitle() {
    if (editMode && onRenameTitle && editingTitle) {
      return (
        <input
          autoFocus
          value={titleDraft}
          placeholder={block.type}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitTitle();
            } else if (e.key === "Escape") {
              setTitleDraft(block.title ?? "");
              setEditingTitle(false);
            }
          }}
          className="h-5 min-w-[120px] rounded border border-primary/50 bg-background px-1.5 text-xs font-semibold text-foreground focus:outline-none"
        />
      );
    }

    if (editMode && onRenameTitle) {
      return (
        <button
          type="button"
          onClick={() => {
            setTitleDraft(block.title ?? "");
            setEditingTitle(true);
          }}
          title="Click to rename block"
          className="truncate rounded px-1 -mx-1 text-left text-xs font-semibold text-foreground transition-colors hover:bg-muted/70"
        >
          {block.title ? (
            block.title
          ) : (
            <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {block.type}
            </span>
          )}
        </button>
      );
    }

    return null;
  }

  const unresolvedCount = annotations.filter((a) => !a.resolved).length;
  const scopeLabel = blockLabel(block, block.id);

  function computePopoverPos(): { left: number; top: number } {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    const width = Math.min(340, vw - 24);
    const rect = badgeRef.current?.getBoundingClientRect();
    if (!rect) {
      return { left: Math.max(12, vw - width - 16), top: 64 };
    }
    const left = Math.max(12, Math.min(vw - width - 12, rect.left));
    const preferredTop = rect.bottom + 6;
    const top =
      preferredTop + 260 > vh && rect.top > 280
        ? Math.max(12, rect.top - 260)
        : Math.max(12, preferredTop);
    return { left, top };
  }

  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current?.contains(target) ||
        badgeRef.current?.contains(target)
      ) {
        return;
      }
      setPopoverOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopoverOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverOpen]);

  const badgeButton =
    unresolvedCount > 0 ? (
      <button
        ref={badgeRef}
        type="button"
        onClick={() => {
          if (annotationMode === "popover") {
            setPopoverOpen((v) => {
              const next = !v;
              if (next) setPopoverPos(computePopoverPos());
              return next;
            });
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
      <div
        ref={popoverRef}
        style={{
          position: "fixed",
          left: popoverPos?.left ?? 16,
          top: popoverPos?.top ?? 64,
          zIndex: 45,
        }}
        className="w-[340px] max-w-[calc(100vw-24px)] rounded-lg border border-border bg-card text-card-foreground shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-border/50 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
          <span className="truncate">Notes on {scopeLabel}</span>
          <button
            type="button"
            onClick={() => setPopoverOpen(false)}
            className="rounded p-0.5 hover:bg-muted hover:text-foreground"
            aria-label="Close notes popover"
          >
            <Icon name="X" className="size-3" />
          </button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-2">
          <AnnotationThread
            threadId={threadId}
            scopeLabel={scopeLabel}
            annotations={annotations}
            showResolved={showResolved}
            onResolve={onResolveAnnotation}
            onDelete={onDeleteAnnotation}
            onReply={onReplyAnnotation}
            onEdit={onEditAnnotation}
            onEditReply={onEditReply}
          />
        </div>
      </div>
    ) : null;

  const rectLayer =
    !hideRectOverlays && !collapsed ? (
      <RectAnnotationsLayer
        annotations={annotations}
        badgeLabels={rectBadgeLabels}
        draftRect={draftRect}
      />
    ) : null;

  if (variant === "compact") {
    const isFrameless =
      block.type === "markdown" && Boolean(block.frameless) && !block.title;
    const showTopRow =
      !isFrameless &&
      Boolean(
        block.title || unresolvedCount > 0 || headerActions || isCollapsible,
      );

    return (
      <section
        data-scratchpad-block={block.id}
        data-collapsed={collapsed ? "true" : undefined}
        draggable={draggableBlock}
        onDragStart={draggableBlock ? onDragStartBlock : undefined}
        onDragEnd={draggableBlock ? onDragEndBlock : undefined}
        className={`group/block relative rounded-lg transition-all duration-150 ${
          isFrameless
            ? editMode
              ? "border border-dashed border-border/80 bg-card/40 px-2.5 py-1.5 focus-within:border-primary/50"
              : "border border-transparent px-2.5 py-1.5"
            : ""
        } ${justUpdated ? "scratchpad-block-updated" : ""} ${
          isDragging
            ? "rotate-[2.5deg] scale-[0.985] opacity-35 ring-1 ring-primary/30"
            : ""
        }`}
      >
        {isFrameless && (
          <div
            className={`mb-0.5 flex items-center justify-between gap-2 transition-opacity group-hover/block:opacity-100 focus-within:opacity-100 ${
              editMode ? "opacity-60" : "opacity-0"
            }`}
          >
            <div className="flex items-center gap-1">
              {draggableBlock && (
                <span
                  title="Drag to reorder block"
                  aria-label="Drag to reorder block"
                  className="inline-flex shrink-0 cursor-grab items-center text-muted-foreground/60 transition-colors hover:text-foreground active:cursor-grabbing"
                >
                  <DragGripSvg className="size-3.5" />
                </span>
              )}
              {badgeButton}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {editMode && onToggleWidth && (
                <button
                  type="button"
                  onClick={onToggleWidth}
                  aria-pressed={block.width === "half"}
                  title={
                    block.width === "half"
                      ? "Switch to full width"
                      : "Switch to half width (2-column)"
                  }
                  aria-label={
                    block.width === "half"
                      ? "Switch to full width"
                      : "Switch to half width"
                  }
                  className={`inline-flex size-5 items-center justify-center rounded transition-colors ${
                    block.width === "half"
                      ? "bg-primary/15 text-primary hover:bg-primary/20"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <WidthToggleSvg className="size-3" />
                </button>
              )}
              {editMode && onRemoveBlock && (
                <button
                  type="button"
                  onClick={onRemoveBlock}
                  title="Delete block"
                  aria-label="Delete block"
                  className="inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                >
                  <Icon name="Trash2" className="size-3" />
                </button>
              )}
              {!collapsed && headerActions}
              {!hasInternalNoteButton && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-5 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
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
        {showTopRow && (
          <div className="mb-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {editMode && onRenameTitle ? (
                renderEditableTitle()
              ) : isCollapsible ? (
                <button
                  type="button"
                  onClick={() => setCollapsed((v) => !v)}
                  aria-expanded={!collapsed}
                  className={`flex min-w-0 items-center gap-1 text-left transition-colors hover:text-foreground ${
                    collapsed ? "text-muted-foreground" : "text-foreground"
                  }`}
                >
                  <Icon
                    name={collapsed ? "ChevronRight" : "ChevronDown"}
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  {block.title ? (
                    <h3 className="truncate text-xs font-semibold">
                      {block.title}
                    </h3>
                  ) : (
                    <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      {block.type}
                    </span>
                  )}
                </button>
              ) : (
                block.title && (
                  <h3 className="truncate text-xs font-semibold text-foreground">
                    {block.title}
                  </h3>
                )
              )}
              {badgeButton}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {!collapsed && headerActions}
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

        {!collapsed && (
          <div
            className={
              flushBody
                ? "overflow-hidden rounded-md border border-border/60 bg-card"
                : ""
            }
          >
            {children}
          </div>
        )}

        {!showTopRow && !isFrameless && !hasInternalNoteButton && !collapsed && (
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

        {rectLayer}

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
            onEdit={onEditAnnotation}
            onEditReply={onEditReply}
          />
        )}
      </section>
    );
  }

  return (
    <section
      data-scratchpad-block={block.id}
      data-collapsed={collapsed ? "true" : undefined}
      draggable={draggableBlock}
      onDragStart={draggableBlock ? onDragStartBlock : undefined}
      onDragEnd={draggableBlock ? onDragEndBlock : undefined}
      className={`group/block relative rounded-lg border border-border bg-card text-card-foreground shadow-2xs transition-all duration-150 ${
        justUpdated ? "scratchpad-block-updated" : ""
      } ${collapsed ? "opacity-80 hover:opacity-100" : ""} ${
        isDragging
          ? "rotate-[2.5deg] scale-[0.985] opacity-35 ring-1 ring-primary/30"
          : ""
      }`}
    >
      <div
        className={`flex items-center justify-between gap-2 bg-muted/20 px-3 py-1.5 ${
          collapsed
            ? "rounded-lg"
            : "rounded-t-lg border-b border-border/50"
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {draggableBlock && (
            <span
              title="Drag to reorder block"
              aria-label="Drag to reorder block"
              className="inline-flex shrink-0 cursor-grab items-center text-muted-foreground/60 transition-colors hover:text-foreground active:cursor-grabbing"
            >
              <DragGripSvg className="size-3.5" />
            </span>
          )}
          {editMode && onRenameTitle ? (
            renderEditableTitle()
          ) : isCollapsible ? (
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-expanded={!collapsed}
              className={`flex min-w-0 items-center gap-1 text-left transition-colors hover:text-foreground ${
                collapsed ? "text-muted-foreground" : "text-foreground"
              }`}
            >
              <Icon
                name={collapsed ? "ChevronRight" : "ChevronDown"}
                className="size-3.5 shrink-0 text-muted-foreground"
              />
              {block.title ? (
                <h3 className="truncate text-xs font-semibold">
                  {block.title}
                </h3>
              ) : (
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {block.type}
                </span>
              )}
            </button>
          ) : block.title ? (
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
          {editMode && onToggleWidth && (
            <button
              type="button"
              onClick={onToggleWidth}
              aria-pressed={block.width === "half"}
              title={
                block.width === "half"
                  ? "Switch to full width"
                  : "Switch to half width (2-column)"
              }
              aria-label={
                block.width === "half"
                  ? "Switch to full width"
                  : "Switch to half width"
              }
              className={`inline-flex size-6 items-center justify-center rounded transition-colors ${
                block.width === "half"
                  ? "bg-primary/15 text-primary hover:bg-primary/20"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <WidthToggleSvg className="size-3.5" />
            </button>
          )}
          {editMode && onRemoveBlock && (
            <button
              type="button"
              onClick={onRemoveBlock}
              title="Delete block"
              aria-label="Delete block"
              className="inline-flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            >
              <Icon name="Trash2" className="size-3.5" />
            </button>
          )}
          {!collapsed && headerActions}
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

      {!collapsed && (
        <div className={flushBody ? "overflow-hidden rounded-b-lg" : "p-3"}>
          {children}
        </div>
      )}

      {rectLayer}

      {popoverOverlay}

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
            onEdit={onEditAnnotation}
            onEditReply={onEditReply}
          />
        </div>
      )}
    </section>
  );
}
