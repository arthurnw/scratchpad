export interface ClientBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const RECT_OVERLAY_ATTR = "data-scratchpad-rect-overlay";
export const FLOATING_COMPOSER_ATTR = "data-scratchpad-floating-composer";
export const HTML_IFRAME_ATTR = "data-scratchpad-html-iframe";

export const RECT_IGNORE_SELECTOR = `[${RECT_OVERLAY_ATTR}], [${FLOATING_COMPOSER_ATTR}], script, style, noscript`;
export const HTML_IFRAME_SELECTOR = `iframe[${HTML_IFRAME_ATTR}]`;

export const RECT_CONTEXT_PAD_PX = 48;
export const RECT_MAX_OUTPUT_DIM = 1280;

export const IFRAME_MSG = {
  extractRect: "extractRect",
  rectExcerpt: "rectExcerpt",
  captureRect: "captureRect",
  rectCapture: "rectCapture",
} as const;

/**
 * Self-contained DOM/SVG text extractor (no module-scope references so it can
 * also be serialized into HtmlBlock's sandboxed srcdoc without drifting).
 */
export function extractTextInClientRect(
  root: HTMLElement,
  selection: ClientBox,
  maxLength = 240,
  ignoreSelector = "[data-scratchpad-rect-overlay], [data-scratchpad-floating-composer], script, style, noscript",
): string | undefined {
  const intersects = (a: ClientBox, b: ClientBox, pad: number): boolean =>
    a.left - pad <= b.right &&
    a.right + pad >= b.left &&
    a.top - pad <= b.bottom &&
    a.bottom + pad >= b.top;

  const isIgnored = (node: Node): boolean => {
    const el =
      node.nodeType === 1 ? (node as Element) : node.parentElement;
    return !el || Boolean(el.closest(ignoreSelector));
  };

  const parts: string[] = [];
  const seenSvgText = new Set<Element>();

  const walker = document.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  let node: Node | null;
  while ((node = walker.nextNode()) !== null) {
    if (isIgnored(node)) continue;
    const raw = (node.nodeValue ?? "").trim();
    if (!raw) continue;

    const parent = node.parentElement;
    const svgTextEl = parent?.closest("text, tspan");
    if (svgTextEl) {
      if (seenSvgText.has(svgTextEl)) continue;
      const r = svgTextEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && intersects(r, selection, 2)) {
        seenSvgText.add(svgTextEl);
        const content = (svgTextEl.textContent ?? "").replace(/\s+/g, " ").trim();
        if (content) parts.push(content);
      }
      continue;
    }

    const textNode = node as Text;
    const text = textNode.nodeValue ?? "";
    const range = document.createRange();
    range.selectNodeContents(textNode);
    const fullRects = Array.from(range.getClientRects());
    if (
      fullRects.length === 0 ||
      !fullRects.some((r) => r.width > 0 && r.height > 0 && intersects(r, selection, 2))
    ) {
      continue;
    }

    const fullBox = range.getBoundingClientRect();
    if (
      fullBox.left >= selection.left - 4 &&
      fullBox.right <= selection.right + 4 &&
      fullBox.top >= selection.top - 4 &&
      fullBox.bottom <= selection.bottom + 4
    ) {
      parts.push(raw);
      continue;
    }

    const words: string[] = [];
    const wordRe = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = wordRe.exec(text)) !== null) {
      range.setStart(textNode, match.index);
      range.setEnd(textNode, match.index + match[0].length);
      const rects = Array.from(range.getClientRects());
      if (
        rects.some((r) => r.width > 0 && r.height > 0 && intersects(r, selection, 1))
      ) {
        words.push(match[0]);
      }
    }
    if (words.length > 0) parts.push(words.join(" "));
  }

  if (parts.length === 0) {
    const visualEls = root.querySelectorAll("img[alt], [aria-label]");
    for (const el of Array.from(visualEls)) {
      if (isIgnored(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && intersects(r, selection, 2)) {
        const label = (
          el.getAttribute("alt") ??
          el.getAttribute("aria-label") ??
          ""
        ).trim();
        if (label) parts.push(label);
      }
    }
  }

  const deduped: string[] = [];
  for (const p of parts) {
    const clean = p.replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const prev = deduped[deduped.length - 1];
    if (prev && (prev === clean || prev.includes(clean))) continue;
    deduped.push(clean);
  }

  if (deduped.length === 0) return undefined;
  const joined = deduped.join(" ").trim();
  if (!joined) return undefined;
  return joined.length > maxLength
    ? `${joined.slice(0, maxLength - 1).trimEnd()}…`
    : joined;
}

/**
 * Self-contained highlight-box renderer for cropped PNG snapshots (also
 * serialized into HtmlBlock's srcdoc so parent and iframe stay identical).
 */
export function drawHighlightOverlay(
  ctx: CanvasRenderingContext2D,
  selection: ClientBox,
  crop: ClientBox,
  scaleX: number,
  scaleY: number,
  primaryColor: string,
): void {
  const x = (selection.left - crop.left) * scaleX;
  const y = (selection.top - crop.top) * scaleY;
  const w = Math.max(2, (selection.right - selection.left) * scaleX);
  const h = Math.max(2, (selection.bottom - selection.top) * scaleY);

  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = primaryColor;
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 0.95;
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(2, Math.round(2 * Math.min(scaleX, scaleY)));
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

/**
 * Shared postMessage request/response bridge for HtmlBlock iframes.
 */
export function requestFromHtmlIframe<T>(
  iframe: HTMLIFrameElement,
  selection: ClientBox,
  reqType: string,
  resType: string,
  extraPayload: Record<string, unknown>,
  parseResponse: (payload: Record<string, unknown>) => T,
  fallback: T,
  timeoutMs: number,
): Promise<T> {
  const iframeRect = iframe.getBoundingClientRect();
  const win = iframe.contentWindow;
  if (
    !win ||
    iframeRect.width <= 0 ||
    iframeRect.height <= 0 ||
    iframeRect.left > selection.right ||
    iframeRect.right < selection.left ||
    iframeRect.top > selection.bottom ||
    iframeRect.bottom < selection.top
  ) {
    return Promise.resolve(fallback);
  }

  const reqId = `sp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const relBox = {
    left: Math.max(0, selection.left - iframeRect.left),
    top: Math.max(0, selection.top - iframeRect.top),
    right: Math.min(iframeRect.width, selection.right - iframeRect.left),
    bottom: Math.min(iframeRect.height, selection.bottom - iframeRect.top),
  };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: T) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMsg);
      clearTimeout(timer);
      resolve(val);
    };

    const onMsg = (e: MessageEvent) => {
      if (e.source !== win) return;
      const data = e.data;
      if (
        !data ||
        data.__scratchpad !== true ||
        data.type !== resType ||
        data.payload?.reqId !== reqId
      ) {
        return;
      }
      finish(parseResponse(data.payload as Record<string, unknown>));
    };

    const timer = setTimeout(() => finish(fallback), timeoutMs);
    window.addEventListener("message", onMsg);
    win.postMessage(
      {
        __scratchpad: true,
        type: reqType,
        payload: { reqId, ...relBox, ...extraPayload },
      },
      "*",
    );
  });
}

/**
 * Generates the inline script injected into HtmlBlock's srcdoc, reusing the
 * exact parent extractTextInClientRect & drawHighlightOverlay implementations.
 */
export function buildIframeRectBridgeScript(): string {
  const extractFn = extractTextInClientRect.toString();
  const drawFn = drawHighlightOverlay.toString();
  const msgJson = JSON.stringify(IFRAME_MSG);

  return `
  const __MSG = ${msgJson};
  const __extractText = (${extractFn});
  const __drawHighlight = (${drawFn});

  window.addEventListener("message", (e) => {
    const d = e.data;
    if (!d || d.__scratchpad !== true || !d.payload) return;
    if (d.type === __MSG.extractRect) {
      const { reqId, left, top, right, bottom } = d.payload;
      const excerpt = document.body
        ? (__extractText(document.body, { left, top, right, bottom }, 240, "script, style, noscript") || "")
        : "";
      post(__MSG.rectExcerpt, { reqId, excerpt });
      return;
    }
    if (d.type === __MSG.captureRect) {
      const { reqId, left, top, right, bottom, pad = ${RECT_CONTEXT_PAD_PX}, primaryColor = "#3b82f6", bgColor = "#ffffff" } = d.payload;
      try {
        const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 600);
        const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 300);
        const sx = window.scrollX || 0;
        const sy = window.scrollY || 0;
        const docW = Math.max(vw, document.documentElement.scrollWidth || vw);
        const docH = Math.max(vh, document.documentElement.scrollHeight || vh);

        const sel = { left: left + sx, top: top + sy, right: right + sx, bottom: bottom + sy };
        const crop = {
          left: Math.max(0, sel.left - pad),
          top: Math.max(0, sel.top - pad),
          right: Math.min(docW, sel.right + pad),
          bottom: Math.min(docH, sel.bottom + pad),
        };
        const cropW = crop.right - crop.left;
        const cropH = crop.bottom - crop.top;
        if (cropW < 4 || cropH < 4) {
          post(__MSG.rectCapture, { reqId, dataUrl: null });
          return;
        }

        const clone = document.documentElement.cloneNode(true);
        clone.querySelectorAll("script").forEach((s) => s.remove());
        clone.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
        const xhtml = new XMLSerializer().serializeToString(clone);
        const svg =
          '<svg xmlns="http://www.w3.org/2000/svg" width="' + docW + '" height="' + docH + '">' +
          '<foreignObject width="100%" height="100%">' + xhtml + '</foreignObject></svg>';
        const svgUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);

        const img = new Image();
        img.onload = () => {
          try {
            const scale = Math.min(window.devicePixelRatio || 2, 2, ${RECT_MAX_OUTPUT_DIM} / Math.max(cropW, cropH, 1));
            const outW = Math.max(1, Math.round(cropW * scale));
            const outH = Math.max(1, Math.round(cropH * scale));
            const canvas = document.createElement("canvas");
            canvas.width = outW;
            canvas.height = outH;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              post(__MSG.rectCapture, { reqId, dataUrl: null });
              return;
            }
            ctx.fillStyle = bgColor;
            ctx.fillRect(0, 0, outW, outH);
            ctx.drawImage(img, crop.left, crop.top, cropW, cropH, 0, 0, outW, outH);
            __drawHighlight(ctx, sel, crop, outW / cropW, outH / cropH, primaryColor);
            post(__MSG.rectCapture, { reqId, dataUrl: canvas.toDataURL("image/png") });
          } catch {
            post(__MSG.rectCapture, { reqId, dataUrl: null });
          }
        };
        img.onerror = () => post(__MSG.rectCapture, { reqId, dataUrl: null });
        img.src = svgUrl;
      } catch {
        post(__MSG.rectCapture, { reqId, dataUrl: null });
      }
    }
  });`;
}
