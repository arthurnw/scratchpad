import { useState, type RefObject } from "react";
import type {
  AnnotationAnchor,
  ScratchpadAnnotation,
} from "@arthurnw/scratchpad-core/schema";
import { Button } from "./primitives.tsx";
import {
  HTML_IFRAME_SELECTOR,
  RECT_OVERLAY_ATTR,
  type ClientBox,
} from "./rectBridge.ts";
import { captureRectSnapshot } from "./rectCapture.ts";
import {
  clientBoxToPercentRect,
  extractTextInClientRect,
  findBestRectTarget,
  requestIframeRectExcerpt,
} from "./rectExtract.ts";
import { rectBadgeLabel, type DraftRectPreview } from "./RectAnnotationsLayer.tsx";
import type { FloatingComposeRequest } from "./FloatingNoteComposer.tsx";

export interface DragBoxState {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

export function BoxSelectSvg({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M5 3a2 2 0 0 0-2 2" />
      <path d="M19 3a2 2 0 0 1 2 2" />
      <path d="M21 19a2 2 0 0 1-2 2" />
      <path d="M5 21a2 2 0 0 1-2-2" />
      <path d="M9 3h1" />
      <path d="M9 21h1" />
      <path d="M14 3h1" />
      <path d="M14 21h1" />
      <path d="M3 9v1" />
      <path d="M21 9v1" />
      <path d="M3 14v1" />
      <path d="M21 14v1" />
    </svg>
  );
}

export function computeRectBadgeLabels(
  annotations: ScratchpadAnnotation[],
): Map<string, string> {
  const labels = new Map<string, string>();
  let idx = 0;
  for (const a of annotations) {
    if (!a.resolved && a.anchor?.kind === "rect") {
      labels.set(a.id, rectBadgeLabel(idx));
      idx += 1;
    }
  }
  return labels;
}

export function getActiveDraftRect(
  composeReq: FloatingComposeRequest | null,
): { blockId: string; rect: DraftRectPreview } | null {
  if (composeReq?.anchor.kind !== "rect") return null;
  return {
    blockId: composeReq.blockId,
    rect: {
      x: composeReq.anchor.x,
      y: composeReq.anchor.y,
      width: composeReq.anchor.width,
      height: composeReq.anchor.height,
    },
  };
}

interface UseAreaAnnotationOptions {
  canvasContentRef: RefObject<HTMLDivElement | null>;
  fullBleedWrapRef: RefObject<HTMLDivElement | null>;
  onOpenComposer: (
    blockId: string,
    anchor: AnnotationAnchor,
    point: { x: number; y: number },
    captureSnapshot: () => Promise<string | null>,
  ) => void;
  onExitOtherModes: () => void;
}

export function useAreaAnnotation({
  canvasContentRef,
  fullBleedWrapRef,
  onOpenComposer,
  onExitOtherModes,
}: UseAreaAnnotationOptions) {
  const [areaAnnotateMode, setAreaAnnotateMode] = useState(false);
  const [dragBox, setDragBox] = useState<DragBoxState | null>(null);

  function exitAreaAnnotateMode() {
    setDragBox(null);
    setAreaAnnotateMode(false);
  }

  function toggleAreaAnnotateMode() {
    onExitOtherModes();
    setDragBox(null);
    setAreaAnnotateMode((v) => !v);
  }

  async function finishAreaDrag(
    selection: ClientBox,
    context: {
      isFullBleedHtml: boolean;
      fullBleedBlockId: string | undefined;
      activePageId: string | undefined;
    },
  ) {
    const widthPx = selection.right - selection.left;
    const heightPx = selection.bottom - selection.top;
    if ((widthPx < 8 && heightPx < 8) || widthPx < 4 || heightPx < 4) {
      return;
    }

    let target: { blockId: string; containerEl: HTMLElement } | null = null;
    if (
      context.isFullBleedHtml &&
      context.fullBleedBlockId &&
      fullBleedWrapRef.current
    ) {
      target = {
        blockId: context.fullBleedBlockId,
        containerEl: fullBleedWrapRef.current,
      };
    } else if (canvasContentRef.current) {
      target = findBestRectTarget(canvasContentRef.current, selection);
    }
    if (!target) return;

    const pct = clientBoxToPercentRect(target.containerEl, selection);
    if (!pct) return;

    const extractedParts: string[] = [];
    const domText = extractTextInClientRect(target.containerEl, selection);
    if (domText) extractedParts.push(domText);

    const iframes = Array.from(
      target.containerEl.querySelectorAll<HTMLIFrameElement>(HTML_IFRAME_SELECTOR),
    );
    if (iframes.length > 0) {
      const iframeResults = await Promise.all(
        iframes.map((iframe) => requestIframeRectExcerpt(iframe, selection)),
      );
      for (const text of iframeResults) {
        if (text) extractedParts.push(text);
      }
    }

    const combined = extractedParts.join(" ").trim();
    const excerpt =
      combined.length > 240
        ? `${combined.slice(0, 239).trimEnd()}…`
        : combined || undefined;

    const anchor: AnnotationAnchor = {
      kind: "rect",
      ...pct,
      ...(excerpt ? { excerpt } : {}),
      ...(target.blockId === "__canvas__" && context.activePageId
        ? { pageId: context.activePageId }
        : {}),
    };

    const captureEl = target.containerEl;
    onOpenComposer(
      target.blockId,
      anchor,
      { x: selection.right + 16, y: selection.top },
      () => captureRectSnapshot(captureEl, selection),
    );
  }

  return {
    areaAnnotateMode,
    dragBox,
    setDragBox,
    toggleAreaAnnotateMode,
    exitAreaAnnotateMode,
    finishAreaDrag,
  };
}

export function AreaAnnotationBanner({ onDone }: { onDone: () => void }) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-primary/25 bg-primary/8 px-4 py-1.5 text-xs text-foreground">
      <div className="flex items-center gap-2">
        <BoxSelectSvg className="size-3.5 text-primary" />
        <span>Drag anywhere on the canvas to annotate an area</span>
        <span className="hidden text-[11px] text-muted-foreground sm:inline">
          · Esc to exit
        </span>
      </div>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="h-6 px-2.5 text-[11px]"
        onClick={onDone}
      >
        Done
      </Button>
    </div>
  );
}

interface AreaDragOverlayProps {
  active: boolean;
  dragBox: DragBoxState | null;
  onDragChange: (next: DragBoxState | null) => void;
  onStartDrag: () => void;
  onFinishDrag: (selection: ClientBox) => void;
}

export function AreaDragOverlay({
  active,
  dragBox,
  onDragChange,
  onStartDrag,
  onFinishDrag,
}: AreaDragOverlayProps) {
  return (
    <>
      {active && (
        <div
          {...{ [RECT_OVERLAY_ATTR]: "" }}
          data-no-sidebar-swipe
          data-no-secondary-panel-swipe
          className="absolute inset-0 z-30 cursor-crosshair select-none touch-none"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            onStartDrag();
            e.currentTarget.setPointerCapture(e.pointerId);
            onDragChange({
              startX: e.clientX,
              startY: e.clientY,
              curX: e.clientX,
              curY: e.clientY,
            });
          }}
          onPointerMove={(e) => {
            if (!dragBox) return;
            onDragChange({ ...dragBox, curX: e.clientX, curY: e.clientY });
          }}
          onPointerUp={(e) => {
            if (!dragBox) return;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            const selection: ClientBox = {
              left: Math.min(dragBox.startX, e.clientX),
              top: Math.min(dragBox.startY, e.clientY),
              right: Math.max(dragBox.startX, e.clientX),
              bottom: Math.max(dragBox.startY, e.clientY),
            };
            onDragChange(null);
            onFinishDrag(selection);
          }}
          onPointerCancel={() => onDragChange(null)}
        />
      )}

      {dragBox && (
        <div
          {...{ [RECT_OVERLAY_ATTR]: "" }}
          style={{
            position: "fixed",
            left: Math.min(dragBox.startX, dragBox.curX),
            top: Math.min(dragBox.startY, dragBox.curY),
            width: Math.abs(dragBox.curX - dragBox.startX),
            height: Math.abs(dragBox.curY - dragBox.startY),
            zIndex: 45,
          }}
          className="pointer-events-none rounded-xs border-2 border-primary bg-primary/15 shadow-xs"
        />
      )}
    </>
  );
}
