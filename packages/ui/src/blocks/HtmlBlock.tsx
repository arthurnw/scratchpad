import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../primitives.tsx";
import { Icon } from "../primitives.tsx";
import {
  HTML_IFRAME_ATTR,
  buildIframeRectBridgeScript,
} from "../rectBridge.ts";
import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";

type HtmlBlockData = Extract<ScratchpadBlock, { type: "html" }>;

interface HtmlBlockProps {
  block: HtmlBlockData;
  fullBleed?: boolean;
  themeVars?: Record<string, string>;
  onUpdateState: (patch: Record<string, unknown>) => void;
  onProposeToChat: (text: string) => void;
}

const THEME_VARS = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--muted",
  "--muted-foreground",
  "--border",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--ring",
];

function collectThemeCss(overrideVars?: Record<string, string>): string {
  const styles = getComputedStyle(document.documentElement);
  const decls: string[] = [];
  for (const name of THEME_VARS) {
    const val = overrideVars?.[name] ?? styles.getPropertyValue(name).trim();
    if (val) decls.push(`${name}: ${val};`);
  }
  return `:root { ${decls.join(" ")} }`;
}

function buildSrcdoc(
  html: string,
  initialState: Record<string, unknown>,
  blockId: string,
  themeCss: string,
): string {
  const safeStateJson = JSON.stringify(initialState)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const safeBlockId = JSON.stringify(blockId)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e");
  const bootstrap = `
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none';">
<style id="__scratchpad_theme__">
${themeCss}
html, body {
  margin: 0;
  padding: 0;
  background: var(--background, transparent);
  color: var(--foreground, inherit);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 13px;
  line-height: 1.5;
}
* { box-sizing: border-box; }
</style>
<script>
(function() {
  const BLOCK_ID = ${safeBlockId};
  let state = ${safeStateJson};
  let lastUserGesture = 0;

  for (const ev of ["pointerdown", "keydown", "click"]) {
    window.addEventListener(ev, () => { lastUserGesture = Date.now(); }, true);
  }

  // Prevent form submission or link navigation inside srcdoc
  window.addEventListener("submit", (e) => { e.preventDefault(); }, true);
  window.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (a) e.preventDefault();
  }, true);

  function post(type, payload) {
    parent.postMessage({ __scratchpad: true, blockId: BLOCK_ID, type, payload }, "*");
  }

  window.scratchpad = {
    getState() { return Object.assign({}, state); },
    setState(patch) {
      if (!patch || typeof patch !== "object") return;
      state = Object.assign({}, state, patch);
      post("state", patch);
    },
    proposeToChat(text) {
      if (typeof text !== "string" || !text.trim()) return;
      const active = (navigator.userActivation && navigator.userActivation.isActive) || (Date.now() - lastUserGesture < 2000);
      if (!active) return;
      post("propose", { text: text.trim().slice(0, 4000) });
    }
  };

  const reportHeight = () => {
    const h = Math.max(
      document.documentElement ? document.documentElement.scrollHeight : 0,
      document.body ? document.body.scrollHeight : 0
    );
    if (h > 0) post("height", { height: h });
  };
${buildIframeRectBridgeScript()}
  window.addEventListener("load", reportHeight);
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(reportHeight);
    window.addEventListener("DOMContentLoaded", () => {
      if (document.body) ro.observe(document.body);
      reportHeight();
    });
  }
})();
</script>`;

  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, (_match, attrs: string) => `<head${attrs}>${bootstrap}`);
  }
  return `<!doctype html><html><head>${bootstrap}</head><body>${html}</body></html>`;
}

function buildStandaloneHtml(
  html: string,
  title: string,
  themeCss: string,
): string {
  const safeTitle = title
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const themeStyle = `
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style id="__scratchpad_theme__">
${themeCss}
html, body {
  margin: 0;
  padding: 0;
  background: var(--background, #ffffff);
  color: var(--foreground, #111827);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 13px;
  line-height: 1.5;
}
* { box-sizing: border-box; }
</style>`;

  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, (_match, attrs: string) => `<head${attrs}>${themeStyle}`);
  }
  return `<!doctype html>\n<html lang="en">\n<head>${themeStyle}\n</head>\n<body>\n${html}\n</body>\n</html>\n`;
}

export function downloadStandaloneHtmlBlock(
  block: HtmlBlockData,
  themeVars?: Record<string, string>,
) {
  const label = block.title || block.id || "mockup";
  const slug =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "mockup";
  const standalone = buildStandaloneHtml(
    block.html,
    label,
    collectThemeCss(themeVars),
  );
  const blob = new Blob([standalone], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function HtmlBlock({
  block,
  fullBleed = false,
  themeVars,
  onUpdateState,
  onProposeToChat,
}: HtmlBlockProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [measuredHeight, setMeasuredHeight] = useState<number>(
    block.height ?? 260,
  );
  const [pendingProposal, setPendingProposal] = useState<string | null>(null);

  const themeKey = themeVars ? JSON.stringify(themeVars) : "";
  const srcdoc = useMemo(
    () =>
      buildSrcdoc(
        block.html,
        block.state ?? {},
        block.id,
        collectThemeCss(themeVars),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [block.html, block.id, themeKey],
  );

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.source !== iframeRef.current?.contentWindow) return;
      const data = e.data;
      if (!data || data.__scratchpad !== true || data.blockId !== block.id) {
        return;
      }
      if (
        data.type === "height" &&
        typeof data.payload?.height === "number" &&
        !fullBleed &&
        !block.height
      ) {
        setMeasuredHeight(Math.max(100, Math.min(1200, data.payload.height)));
      } else if (
        data.type === "state" &&
        data.payload &&
        typeof data.payload === "object" &&
        !Array.isArray(data.payload)
      ) {
        const cleanPatch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(data.payload as Record<string, unknown>)) {
          if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
          cleanPatch[k] = v;
        }
        onUpdateState(cleanPatch);
      } else if (
        data.type === "propose" &&
        typeof data.payload?.text === "string"
      ) {
        setPendingProposal(data.payload.text);
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [block.id, block.height, fullBleed, onUpdateState]);

  return (
    <div className={fullBleed ? "flex h-full flex-col" : "space-y-1.5"}>
      {pendingProposal && (
        <div className="flex items-center justify-between gap-2 border-b border-primary/40 bg-primary/10 px-3 py-1.5 text-xs">
          <span className="truncate text-foreground">
            Insert into chat: “{pendingProposal.slice(0, 80)}
            {pendingProposal.length > 80 ? "…" : ""}”
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => setPendingProposal(null)}
            >
              Dismiss
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-6 gap-1 px-2 text-xs"
              onClick={() => {
                onProposeToChat(pendingProposal);
                setPendingProposal(null);
              }}
            >
              <Icon name="CornerDownLeft" className="size-3" />
              Insert
            </Button>
          </div>
        </div>
      )}

      <iframe
        ref={iframeRef}
        {...{ [HTML_IFRAME_ATTR]: block.id }}
        title={block.title ?? `Scratchpad HTML (${block.id})`}
        sandbox="allow-scripts allow-forms"
        srcDoc={srcdoc}
        style={fullBleed ? undefined : { height: `${measuredHeight}px` }}
        className={
          fullBleed
            ? "h-full w-full flex-1 border-0 bg-background"
            : "block w-full border-0 bg-background"
        }
      />
    </div>
  );
}
