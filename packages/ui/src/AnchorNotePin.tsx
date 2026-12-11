import {
  createContext,
  useContext,
  type MouseEvent,
  type ReactNode,
} from "react";
import type {
  AnnotationAnchor,
  ScratchpadAnnotation,
} from "@arthurnw/scratchpad-core/schema";
import { Icon } from "./primitives.tsx";
import type { AnnotationDisplayMode } from "./BlockShell.tsx";

export function anchorKey(anchor?: AnnotationAnchor): string {
  if (!anchor || anchor.kind === "block") return "block";
  switch (anchor.kind) {
    case "item":
      return `item:${anchor.itemId}`;
    case "row":
      return `row:${anchor.rowIndex}`;
    case "lines":
      return `lines:${anchor.start}-${anchor.end}`;
    case "quote":
      return `quote:${anchor.quote}`;
    case "point":
      return `point:${anchor.x},${anchor.y}`;
    case "rect":
      return `rect:${anchor.x},${anchor.y},${anchor.width},${anchor.height}`;
  }
}

export interface AnnotationUiContextValue {
  annotations: ScratchpadAnnotation[];
  annotationMode: AnnotationDisplayMode;
  sidebarOpen: boolean;
  hoveredAnnotationIds: string[];
  setHoveredAnnotationIds: (ids: string[]) => void;
  focusedAnnotationIds: string[];
  onPinClick: (
    blockId: string,
    anchor: AnnotationAnchor,
    notes: ScratchpadAnnotation[],
    anchorEl: HTMLElement,
  ) => void;
}

const AnnotationUiContext = createContext<AnnotationUiContextValue | null>(null);

export function AnnotationUiProvider({
  value,
  children,
}: {
  value: AnnotationUiContextValue;
  children: ReactNode;
}) {
  return (
    <AnnotationUiContext.Provider value={value}>
      {children}
    </AnnotationUiContext.Provider>
  );
}

export function useAnnotationUi(): AnnotationUiContextValue | null {
  return useContext(AnnotationUiContext);
}

export function getAnchorState(
  ctx: AnnotationUiContextValue | null,
  blockId: string,
  anchor: AnnotationAnchor,
): {
  notes: ScratchpadAnnotation[];
  hasNotes: boolean;
  isHighlighted: boolean;
} {
  if (!ctx) return { notes: [], hasNotes: false, isHighlighted: false };
  const targetKey = anchorKey(anchor);
  const notes = ctx.annotations.filter(
    (a) =>
      !a.resolved &&
      a.blockId === blockId &&
      anchorKey(a.anchor) === targetKey,
  );
  const isHighlighted = notes.some(
    (n) =>
      ctx.hoveredAnnotationIds.includes(n.id) ||
      ctx.focusedAnnotationIds.includes(n.id),
  );
  return { notes, hasNotes: notes.length > 0, isHighlighted };
}

export function useAnchorNotes(
  blockId: string,
  anchor: AnnotationAnchor,
): {
  notes: ScratchpadAnnotation[];
  hasNotes: boolean;
  isHighlighted: boolean;
} {
  return getAnchorState(useAnnotationUi(), blockId, anchor);
}

export function AnchorNotePin({
  blockId,
  anchor,
  className = "",
}: {
  blockId: string;
  anchor: AnnotationAnchor;
  className?: string;
}) {
  const ctx = useAnnotationUi();
  const { notes, hasNotes, isHighlighted } = useAnchorNotes(blockId, anchor);

  if (!ctx || !hasNotes) return null;

  const preview =
    notes.length === 1
      ? notes[0].body
      : `${notes.length} notes — ${notes[0].body}`;

  function handleClick(e: MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    ctx!.onPinClick(blockId, anchor, notes, e.currentTarget);
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      onMouseEnter={() => ctx.setHoveredAnnotationIds(notes.map((n) => n.id))}
      onMouseLeave={() => ctx.setHoveredAnnotationIds([])}
      title={preview}
      aria-label={
        notes.length === 1
          ? `View note: ${notes[0].body}`
          : `View ${notes.length} notes on this item`
      }
      className={`inline-flex h-6 shrink-0 items-center justify-center gap-1 rounded-md border px-1.5 text-[11px] font-medium leading-none transition-colors ${
        isHighlighted
          ? "border-primary bg-primary text-primary-foreground shadow-2xs"
          : "border-primary/25 bg-primary/12 text-primary hover:bg-primary/20"
      } ${className}`}
    >
      <Icon name="MessageSquare" className="size-3" />
      <span className="tabular-nums">{notes.length}</span>
    </button>
  );
}
