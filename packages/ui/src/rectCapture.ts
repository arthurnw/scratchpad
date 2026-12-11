import { domToCanvas } from "modern-screenshot";
import {
  HTML_IFRAME_SELECTOR,
  IFRAME_MSG,
  RECT_CONTEXT_PAD_PX,
  RECT_IGNORE_SELECTOR,
  RECT_MAX_OUTPUT_DIM,
  drawHighlightOverlay,
  requestFromHtmlIframe,
  type ClientBox,
} from "./rectBridge.ts";

function resolveThemeColor(el: HTMLElement, varName: string, fallback: string): string {
  const styles = getComputedStyle(el);
  const val =
    styles.getPropertyValue(varName).trim() ||
    getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return val || fallback;
}

function clampCropBox(selection: ClientBox, bounds: DOMRect, pad = RECT_CONTEXT_PAD_PX): ClientBox {
  return {
    left: Math.max(bounds.left, selection.left - pad),
    top: Math.max(bounds.top, selection.top - pad),
    right: Math.min(bounds.right, selection.right + pad),
    bottom: Math.min(bounds.bottom, selection.bottom + pad),
  };
}

function tryCaptureSingleImage(
  containerEl: HTMLElement,
  selection: ClientBox,
  primaryColor: string,
  bgColor: string,
): string | null {
  const imgs = Array.from(containerEl.querySelectorAll("img"));
  const hit = imgs.find((img) => {
    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return false;
    const r = img.getBoundingClientRect();
    return (
      r.width > 0 &&
      r.height > 0 &&
      selection.left >= r.left - 4 &&
      selection.right <= r.right + 4 &&
      selection.top >= r.top - 4 &&
      selection.bottom <= r.bottom + 4
    );
  });
  if (!hit) return null;

  try {
    const imgRect = hit.getBoundingClientRect();
    const crop = clampCropBox(selection, imgRect);
    const cropW = crop.right - crop.left;
    const cropH = crop.bottom - crop.top;
    if (cropW < 4 || cropH < 4) return null;

    const natScaleX = hit.naturalWidth / imgRect.width;
    const natScaleY = hit.naturalHeight / imgRect.height;
    const srcX = Math.max(0, (crop.left - imgRect.left) * natScaleX);
    const srcY = Math.max(0, (crop.top - imgRect.top) * natScaleY);
    const srcW = Math.min(hit.naturalWidth - srcX, cropW * natScaleX);
    const srcH = Math.min(hit.naturalHeight - srcY, cropH * natScaleY);

    const outScale = Math.min(2, RECT_MAX_OUTPUT_DIM / Math.max(cropW, cropH, 1));
    const outW = Math.max(1, Math.round(cropW * outScale));
    const outH = Math.max(1, Math.round(cropH * outScale));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(hit, srcX, srcY, srcW, srcH, 0, 0, outW, outH);
    drawHighlightOverlay(ctx, selection, crop, outW / cropW, outH / cropH, primaryColor);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

/**
 * Capture a padded, cropped PNG data URL of the dragged selection area
 * with the selected rectangle highlighted for visual context.
 */
export async function captureRectSnapshot(
  containerEl: HTMLElement,
  selection: ClientBox,
): Promise<string | null> {
  const primaryColor = resolveThemeColor(containerEl, "--primary", "#3b82f6");
  const bgColor =
    resolveThemeColor(containerEl, "--card", "") ||
    resolveThemeColor(containerEl, "--background", "#ffffff");

  // 1. If the selection lies inside a sandboxed HtmlBlock iframe, capture via postMessage
  const iframes = Array.from(
    containerEl.querySelectorAll<HTMLIFrameElement>(HTML_IFRAME_SELECTOR),
  );
  const hitIframe = iframes.find((iframe) => {
    const r = iframe.getBoundingClientRect();
    return (
      r.width > 0 &&
      r.height > 0 &&
      selection.left >= r.left - 8 &&
      selection.right <= r.right + 8 &&
      selection.top >= r.top - 8 &&
      selection.bottom <= r.bottom + 8
    );
  });
  if (hitIframe) {
    const iframeShot = await requestFromHtmlIframe<string | null>(
      hitIframe,
      selection,
      IFRAME_MSG.captureRect,
      IFRAME_MSG.rectCapture,
      { pad: RECT_CONTEXT_PAD_PX, primaryColor, bgColor },
      (payload) =>
        typeof payload.dataUrl === "string" &&
        payload.dataUrl.startsWith("data:image/png;base64,")
          ? payload.dataUrl
          : null,
      null,
      1500,
    );
    if (iframeShot) return iframeShot;
  }

  // 2. Fast path for pure <img> selections (ImageBlock, CompareBlock)
  const imgShot = tryCaptureSingleImage(containerEl, selection, primaryColor, bgColor);
  if (imgShot) return imgShot;

  // 3. General DOM / SVG / Mermaid / Recharts capture via modern-screenshot
  try {
    const containerRect = containerEl.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) return null;
    if (containerRect.height > 8000) return null;

    const crop = clampCropBox(selection, containerRect);
    const cropW = crop.right - crop.left;
    const cropH = crop.bottom - crop.top;
    if (cropW < 4 || cropH < 4) return null;

    const isLargeSurface =
      containerRect.height > 2000 ||
      containerRect.width * containerRect.height > 2_500_000;
    const renderScale = isLargeSurface
      ? 1
      : Math.min(window.devicePixelRatio || 2, 2);

    const fullCanvas = await domToCanvas(containerEl, {
      scale: renderScale,
      backgroundColor: bgColor,
      filter: (node) =>
        !(node instanceof Element && node.closest(RECT_IGNORE_SELECTOR)),
    });

    if (fullCanvas.width <= 0 || fullCanvas.height <= 0) return null;

    const scaleX = fullCanvas.width / containerRect.width;
    const scaleY = fullCanvas.height / containerRect.height;

    const srcX = Math.max(0, (crop.left - containerRect.left) * scaleX);
    const srcY = Math.max(0, (crop.top - containerRect.top) * scaleY);
    const srcW = Math.min(fullCanvas.width - srcX, cropW * scaleX);
    const srcH = Math.min(fullCanvas.height - srcY, cropH * scaleY);
    if (srcW < 2 || srcH < 2) return null;

    const outScale = Math.min(
      renderScale,
      RECT_MAX_OUTPUT_DIM / Math.max(cropW, cropH, 1),
    );
    const outW = Math.max(1, Math.round(cropW * outScale));
    const outH = Math.max(1, Math.round(cropH * outScale));

    const outCanvas = document.createElement("canvas");
    outCanvas.width = outW;
    outCanvas.height = outH;
    const ctx = outCanvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(fullCanvas, srcX, srcY, srcW, srcH, 0, 0, outW, outH);
    drawHighlightOverlay(ctx, selection, crop, outW / cropW, outH / cropH, primaryColor);

    return outCanvas.toDataURL("image/png");
  } catch {
    return null;
  }
}
