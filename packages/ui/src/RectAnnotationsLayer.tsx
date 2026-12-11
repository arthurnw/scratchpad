import type { ScratchpadAnnotation } from "@arthurnw/scratchpad-core/schema";
import { useAnnotationUi } from "./AnchorNotePin.tsx";
import { RECT_OVERLAY_ATTR } from "./rectBridge.ts";

export interface DraftRectPreview {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function rectBadgeLabel(index: number): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  if (index < letters.length) return letters[index];
  const cycle = Math.floor(index / letters.length);
  return `${letters[index % letters.length]}${cycle}`;
}

interface RectAnnotationsLayerProps {
  annotations: ScratchpadAnnotation[];
  /** Optional map from annotation ID to global badge label (A, B, C...) */
  badgeLabels?: Map<string, string>;
  /** Draft box currently being composed in FloatingNoteComposer */
  draftRect?: DraftRectPreview | null;
}

export function RectAnnotationsLayer({
  annotations,
  badgeLabels,
  draftRect,
}: RectAnnotationsLayerProps) {
  const ui = useAnnotationUi();

  const rectNotes = annotations.filter(
    (a) => !a.resolved && a.anchor?.kind === "rect",
  );

  if (rectNotes.length === 0 && !draftRect) return null;

  return (
    <div
      {...{ [RECT_OVERLAY_ATTR]: "" }}
      className="pointer-events-none absolute inset-0 z-20 overflow-visible"
    >
      {rectNotes.map((note, idx) => {
        if (note.anchor?.kind !== "rect") return null;
        const { x, y, width, height } = note.anchor;
        const isActive = Boolean(
          ui &&
            (ui.hoveredAnnotationIds.includes(note.id) ||
              ui.focusedAnnotationIds.includes(note.id)),
        );
        const label = badgeLabels?.get(note.id) ?? rectBadgeLabel(idx);

        return (
          <div
            key={note.id}
            style={{
              left: `${x}%`,
              top: `${y}%`,
              width: `${width}%`,
              height: `${height}%`,
            }}
            className={`pointer-events-none absolute rounded-xs border-2 transition-colors ${
              isActive
                ? "border-primary bg-primary/15 shadow-xs"
                : "border-primary/80 bg-primary/5"
            }`}
          >
            <button
              type="button"
              data-scratchpad-rect-pin={note.id}
              title={note.body}
              onMouseEnter={() => ui?.setHoveredAnnotationIds([note.id])}
              onMouseLeave={() => ui?.setHoveredAnnotationIds([])}
              onClick={(e) => {
                e.stopPropagation();
                if (note.anchor) {
                  ui?.onPinClick(note.blockId, note.anchor, [note], e.currentTarget);
                }
              }}
              className="pointer-events-auto absolute -right-2.5 -top-2.5 flex size-5 items-center justify-center rounded-full border-2 border-background bg-primary text-[10px] font-semibold leading-none text-primary-foreground shadow-sm transition-transform hover:scale-110"
            >
              {label}
            </button>
          </div>
        );
      })}

      {/* Draft box while composer is open */}
      {draftRect && (
        <div
          style={{
            left: `${draftRect.x}%`,
            top: `${draftRect.y}%`,
            width: `${draftRect.width}%`,
            height: `${draftRect.height}%`,
          }}
          className="pointer-events-none absolute rounded-xs border-2 border-primary bg-primary/12 shadow-xs"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-2.5 -top-2.5 flex size-5 items-center justify-center rounded-full border-2 border-background bg-primary text-[10px] font-semibold leading-none text-primary-foreground shadow-sm"
          >
            +
          </span>
        </div>
      )}
    </div>
  );
}
