import {
  IFRAME_MSG,
  extractTextInClientRect,
  requestFromHtmlIframe,
  type ClientBox,
} from "./rectBridge.ts";

export { extractTextInClientRect, type ClientBox };

function intersectionArea(a: ClientBox, b: ClientBox): number {
  const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return x * y;
}

/**
 * Determine whether a dragged viewport box belongs cleanly to a single
 * Scratchpad block or spans the broader canvas.
 */
export function findBestRectTarget(
  canvasRoot: HTMLElement,
  selection: ClientBox,
): { blockId: string; containerEl: HTMLElement } {
  const selArea = Math.max(
    1,
    (selection.right - selection.left) * (selection.bottom - selection.top),
  );
  const blockEls = Array.from(
    canvasRoot.querySelectorAll<HTMLElement>("[data-scratchpad-block]"),
  );

  let bestEl: HTMLElement | null = null;
  let bestBlockId: string | null = null;
  let bestRatio = 0;

  for (const el of blockEls) {
    const blockId = el.getAttribute("data-scratchpad-block");
    if (!blockId) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const ratio = intersectionArea(selection, rect) / selArea;
    if (ratio > bestRatio) {
      bestRatio = ratio;
      bestEl = el;
      bestBlockId = blockId;
    }
  }

  if (bestEl && bestBlockId && bestRatio >= 0.7) {
    return { blockId: bestBlockId, containerEl: bestEl };
  }
  return { blockId: "__canvas__", containerEl: canvasRoot };
}

/**
 * Ask a sandboxed HtmlBlock iframe to extract text intersecting a viewport box.
 */
export function requestIframeRectExcerpt(
  iframe: HTMLIFrameElement,
  selection: ClientBox,
  timeoutMs = 250,
): Promise<string | undefined> {
  return requestFromHtmlIframe<string | undefined>(
    iframe,
    selection,
    IFRAME_MSG.extractRect,
    IFRAME_MSG.rectExcerpt,
    {},
    (payload) =>
      typeof payload.excerpt === "string" && payload.excerpt.trim()
        ? payload.excerpt.trim()
        : undefined,
    undefined,
    timeoutMs,
  );
}

export function clientBoxToPercentRect(
  container: HTMLElement,
  selection: ClientBox,
): { x: number; y: number; width: number; height: number } | null {
  const rect = container.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const clampedLeft = Math.max(rect.left, Math.min(rect.right, selection.left));
  const clampedTop = Math.max(rect.top, Math.min(rect.bottom, selection.top));
  const clampedRight = Math.max(rect.left, Math.min(rect.right, selection.right));
  const clampedBottom = Math.max(rect.top, Math.min(rect.bottom, selection.bottom));

  const x = ((clampedLeft - rect.left) / rect.width) * 100;
  const y = ((clampedTop - rect.top) / rect.height) * 100;
  const width = ((clampedRight - clampedLeft) / rect.width) * 100;
  const height = ((clampedBottom - clampedTop) / rect.height) * 100;
  if (width <= 0 || height <= 0) return null;

  return {
    x: Number(Math.max(0, Math.min(100, x)).toFixed(2)),
    y: Number(Math.max(0, Math.min(100, y)).toFixed(2)),
    width: Number(Math.max(0.5, Math.min(100 - x, width)).toFixed(2)),
    height: Number(Math.max(0.5, Math.min(100 - y, height)).toFixed(2)),
  };
}
