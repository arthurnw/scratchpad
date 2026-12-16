import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Button, Icon } from "./primitives.tsx";
import {
  DEFAULT_ZOOM_PAN,
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_STEP,
  isTransformed,
  panBy,
  toggleDoubleClickZoom,
  zoomAtPoint,
  zoomFromWheelDelta,
  type ZoomPanState,
} from "./zoomPan.ts";

export interface ZoomPanLightboxProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  caption?: string;
  themeVars?: Record<string, string>;
  toolbarExtra?: ReactNode;
  children: ReactNode;
}

interface PointerPoint {
  x: number;
  y: number;
}

function getStageAnchor(
  stage: HTMLElement | null,
  clientX: number,
  clientY: number,
): { anchorX: number; anchorY: number } {
  if (!stage) return { anchorX: 0, anchorY: 0 };
  const rect = stage.getBoundingClientRect();
  return {
    anchorX: clientX - (rect.left + rect.width / 2),
    anchorY: clientY - (rect.top + rect.height / 2),
  };
}

export function ZoomPanLightbox({
  open,
  onClose,
  title,
  caption,
  themeVars,
  toolbarExtra,
  children,
}: ZoomPanLightboxProps) {
  const [view, setView] = useState<ZoomPanState>(DEFAULT_ZOOM_PAN);
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef<Map<number, PointerPoint>>(new Map());
  const dragSessionRef = useRef<{
    startX: number;
    startY: number;
    startedOnBackdrop: boolean;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setView(DEFAULT_ZOOM_PAN);
      setDragging(false);
      pointersRef.current.clear();
      dragSessionRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setView((cur) => zoomAtPoint(cur, cur.scale * ZOOM_STEP, 0, 0));
        return;
      }
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        setView((cur) => zoomAtPoint(cur, cur.scale / ZOOM_STEP, 0, 0));
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        setView(DEFAULT_ZOOM_PAN);
        return;
      }
      const step = e.shiftKey ? 160 : 80;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setView((cur) => panBy(cur, step, 0));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setView((cur) => panBy(cur, -step, 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setView((cur) => panBy(cur, 0, step));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setView((cur) => panBy(cur, 0, -step));
      }
    }

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const stage = stageRef.current;
    if (!stage) return;

    function handleWheel(e: WheelEvent) {
      e.preventDefault();
      e.stopPropagation();
      const isPinch = e.ctrlKey || e.metaKey;
      if (!isPinch && Math.abs(e.deltaX) > 0) {
        setView((cur) => panBy(cur, -e.deltaX, -e.deltaY));
        return;
      }
      const { anchorX, anchorY } = getStageAnchor(
        stageRef.current,
        e.clientX,
        e.clientY,
      );
      setView((cur) => {
        const nextScale = zoomFromWheelDelta(cur.scale, e.deltaY, isPinch);
        return zoomAtPoint(cur, nextScale, anchorX, anchorY);
      });
    }

    stage.addEventListener("wheel", handleWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleWheel);
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      dragSessionRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startedOnBackdrop: e.target === stageRef.current,
        moved: false,
      };
      setDragging(true);
    } else if (dragSessionRef.current) {
      dragSessionRef.current.moved = true;
    }
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const prev = pointersRef.current.get(e.pointerId);
    if (!prev) return;

    const nextPoint = { x: e.clientX, y: e.clientY };

    if (pointersRef.current.size === 1) {
      const dx = nextPoint.x - prev.x;
      const dy = nextPoint.y - prev.y;
      pointersRef.current.set(e.pointerId, nextPoint);

      if (dragSessionRef.current && !dragSessionRef.current.moved) {
        const dist = Math.hypot(
          nextPoint.x - dragSessionRef.current.startX,
          nextPoint.y - dragSessionRef.current.startY,
        );
        if (dist > 4) {
          dragSessionRef.current.moved = true;
        }
      }

      if (dx !== 0 || dy !== 0) {
        setView((cur) => panBy(cur, dx, dy));
      }
      return;
    }

    if (pointersRef.current.size === 2) {
      const entries = Array.from(pointersRef.current.entries());
      const otherEntry = entries.find(([id]) => id !== e.pointerId);
      if (!otherEntry) return;
      const other = otherEntry[1];

      const prevMidX = (prev.x + other.x) / 2;
      const prevMidY = (prev.y + other.y) / 2;
      const prevDist = Math.hypot(prev.x - other.x, prev.y - other.y);

      pointersRef.current.set(e.pointerId, nextPoint);

      const nextMidX = (nextPoint.x + other.x) / 2;
      const nextMidY = (nextPoint.y + other.y) / 2;
      const nextDist = Math.hypot(nextPoint.x - other.x, nextPoint.y - other.y);

      const panDx = nextMidX - prevMidX;
      const panDy = nextMidY - prevMidY;
      const { anchorX, anchorY } = getStageAnchor(
        stageRef.current,
        nextMidX,
        nextMidY,
      );

      setView((cur) => {
        let updated = panBy(cur, panDx, panDy);
        if (prevDist > 0 && nextDist > 0) {
          updated = zoomAtPoint(
            updated,
            updated.scale * (nextDist / prevDist),
            anchorX,
            anchorY,
          );
        }
        return updated;
      });
    }
  }

  function handlePointerEnd(e: PointerEvent<HTMLDivElement>) {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const wasSinglePointer = pointersRef.current.size === 1;
    pointersRef.current.delete(e.pointerId);

    if (pointersRef.current.size === 0) {
      setDragging(false);
      const session = dragSessionRef.current;
      dragSessionRef.current = null;
      if (wasSinglePointer && session && !session.moved && session.startedOnBackdrop) {
        onClose();
      }
    }
  }

  function handleDoubleClick(e: MouseEvent<HTMLDivElement>) {
    const { anchorX, anchorY } = getStageAnchor(
      stageRef.current,
      e.clientX,
      e.clientY,
    );
    setView((cur) => toggleDoubleClickZoom(cur, anchorX, anchorY));
  }

  const transformed = isTransformed(view);

  const overlay = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title ?? "Fullscreen view"}
      data-no-sidebar-swipe
      data-no-secondary-panel-swipe
      style={themeVars as CSSProperties | undefined}
      className="fixed inset-0 z-[100] flex flex-col bg-background/95 text-foreground backdrop-blur-sm"
    >
      <div className="z-10 flex shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-background/90 px-4 py-2 backdrop-blur-xs">
        <div className="min-w-0 truncate text-sm font-medium text-foreground">
          {title ?? "Preview"}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span className="mr-2 hidden text-[11px] text-muted-foreground md:inline">
            Drag to pan · Scroll to zoom · Esc to close
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Zoom out"
            disabled={view.scale <= MIN_ZOOM}
            onClick={() =>
              setView((cur) => zoomAtPoint(cur, cur.scale / ZOOM_STEP, 0, 0))
            }
          >
            <Icon name="Minus" className="size-3.5" />
          </Button>
          <button
            type="button"
            onClick={() => setView(DEFAULT_ZOOM_PAN)}
            title="Reset zoom and position (0)"
            className="w-12 cursor-pointer rounded px-1 py-0.5 text-center font-mono text-xs tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {Math.round(view.scale * 100)}%
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Zoom in"
            disabled={view.scale >= MAX_ZOOM}
            onClick={() =>
              setView((cur) => zoomAtPoint(cur, cur.scale * ZOOM_STEP, 0, 0))
            }
          >
            <Icon name="Plus" className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={!transformed}
            onClick={() => setView(DEFAULT_ZOOM_PAN)}
          >
            Reset
          </Button>
          {toolbarExtra}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="ml-1 size-7"
            aria-label="Close fullscreen"
            onClick={onClose}
          >
            <Icon name="X" className="size-4" />
          </Button>
        </div>
      </div>

      <div
        ref={stageRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onDoubleClick={handleDoubleClick}
        className={`relative flex flex-1 items-center justify-center overflow-hidden p-6 select-none touch-none ${
          dragging ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        <div
          style={{
            transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
            transformOrigin: "center center",
          }}
          className="will-change-transform"
        >
          {children}
        </div>
      </div>

      {caption && (
        <div className="z-10 shrink-0 border-t border-border/60 bg-background/90 px-4 py-2 text-center text-xs text-muted-foreground">
          {caption}
        </div>
      )}
    </div>
  );

  return createPortal(overlay, document.body);
}
