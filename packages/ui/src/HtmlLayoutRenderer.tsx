import {
  createElement,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Button } from "./primitives.tsx";
import { Icon } from "./primitives.tsx";
import { escapeHtmlAttr } from "./sanitize.ts";
import type { AnnotationAnchor } from "@arthurnw/scratchpad-core/schema";

const ALLOWED_TAGS = new Set([
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "aside",
  "nav",
  "details",
  "summary",
  "hr",
  "br",
  "span",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "blockquote",
  "pre",
  "code",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "ins",
  "mark",
  "small",
  "sub",
  "sup",
  "kbd",
  "abbr",
  "time",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "figure",
  "figcaption",
  "a",
]);

const VOID_TAGS = new Set(["br", "hr"]);

const UNSAFE_CSS_VALUE = /(?:url\s*\(|expression\s*\(|javascript:|@import|behavior\s*:)/i;

function parseSafeStyle(raw: string): CSSProperties {
  const result: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim();
    const val = part.slice(colon + 1).trim();
    if (!prop || !val) continue;
    if (UNSAFE_CSS_VALUE.test(val)) continue;
    if (prop.startsWith("--")) {
      result[prop] = val;
    } else {
      const camel = prop.replace(/-([a-z])/g, (_, ch: string) =>
        ch.toUpperCase(),
      );
      result[camel] = val;
    }
  }
  return result as CSSProperties;
}

function balanceCssBraces(css: string): string {
  // Prevent an unmatched `}` inside layout <style> from breaking out of the
  // `[data-scratchpad-canvas="..."] { ... }` nesting scope into host chrome.
  let depth = 0;
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < css.length) {
        out += css[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
    } else if (ch === "{") {
      depth++;
      out += ch;
    } else if (ch === "}") {
      if (depth > 0) {
        depth--;
        out += ch;
      }
    } else {
      out += ch;
    }
  }
  while (depth > 0) {
    out += "}";
    depth--;
  }
  return out;
}

function sanitizeScopedCss(raw: string, scopeAttr: string): string {
  // Strip @import, expression(), javascript:, url(...), and </style tags to keep CSS self-contained and safe
  const cleaned = balanceCssBraces(
    raw
      .replace(/<\/style/gi, "")
      .replace(/@import[^;]*;?/gi, "")
      .replace(/url\s*\([^)]*\)/gi, "")
      .replace(/expression\s*\([^)]*\)/gi, "")
      .replace(/javascript:/gi, "")
      .replace(/behavior\s*:[^;]*;?/gi, ""),
  );
  // CSS nesting scopes every selector inside the canvas root so styles cannot leak to BB chrome
  return `[data-scratchpad-canvas="${scopeAttr}"] {\n${cleaned}\n}`;
}

function normalizeBlockTags(html: string): string {
  // HTML5 DOMParser does not recognize self-closing custom tags like <block id="x" />
  return html.replace(/<block\b([^>]*?)\/>/gi, "<block$1></block>");
}

function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("#")
  );
}

const EDITABLE_TEXT_TAGS = new Set([
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "dt",
  "dd",
  "figcaption",
  "div",
]);

const CONTAINER_ONLY_DESCENDANTS = new Set([
  "block",
  "div",
  "section",
  "article",
  "ul",
  "ol",
  "table",
  "details",
  "header",
  "footer",
  "main",
  "aside",
  "nav",
]);

function isEditableTextElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (!EDITABLE_TEXT_TAGS.has(tag)) return false;
  if (!el.textContent?.trim()) return false;
  for (const desc of Array.from(el.querySelectorAll("*"))) {
    if (CONTAINER_ONLY_DESCENDANTS.has(desc.tagName.toLowerCase())) {
      return false;
    }
  }
  return true;
}

const INLINE_FORMAT_TAGS = new Set([
  "strong",
  "b",
  "em",
  "i",
  "code",
  "u",
  "s",
  "del",
  "mark",
  "a",
  "span",
  "br",
]);

function sanitizeInlineHtml(rawHtml: string): string {
  const parsed = new DOMParser().parseFromString(rawHtml, "text/html");
  function cleanNode(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    const inner = Array.from(el.childNodes).map(cleanNode).join("");
    if (!INLINE_FORMAT_TAGS.has(tag)) return inner;
    if (tag === "br") return "<br>";
    if (tag === "a") {
      const href = el.getAttribute("href") ?? "";
      if (isSafeHref(href)) {
        const safeHref = escapeHtmlAttr(href.trim());
        return `<a href="${safeHref}">${inner}</a>`;
      }
      return inner;
    }
    if (tag === "span") {
      const cls = el.getAttribute("class");
      return cls ? `<span class="${escapeHtmlAttr(cls)}">${inner}</span>` : inner;
    }
    return `<${tag}>${inner}</${tag}>`;
  }
  return Array.from(parsed.body.childNodes).map(cleanNode).join("").trim();
}

function patchLayoutNodeHtml(
  layout: string,
  nodePath: number[],
  nextInnerHtml: string,
): { layout: string; before: string; after: string } | null {
  const normalized = normalizeBlockTags(layout);
  const doc = new DOMParser().parseFromString(normalized, "text/html");
  const styles: string[] = [];
  for (const styleEl of Array.from(doc.querySelectorAll("style"))) {
    styles.push(styleEl.outerHTML);
    styleEl.remove();
  }

  let current: Node | undefined = doc.body;
  for (const idx of nodePath) {
    current = current?.childNodes[idx];
    if (!current) return null;
  }
  if (current.nodeType !== Node.ELEMENT_NODE) return null;
  const targetEl = current as Element;
  const beforeText = (targetEl.textContent ?? "").trim();
  const beforeHtml = targetEl.innerHTML.trim();
  const sanitized = sanitizeInlineHtml(nextInnerHtml);
  if (sanitized === beforeHtml) return null;

  targetEl.innerHTML = sanitized;
  const afterText = (targetEl.textContent ?? "").trim();
  const rebuilt = `${styles.join("")}${doc.body.innerHTML}`;
  return { layout: rebuilt, before: beforeText, after: afterText };
}

interface HtmlLayoutRendererProps {
  layout: string;
  scopeId: string;
  editMode?: boolean;
  onUpdateLayout?: (
    nextLayout: string,
    meta: { summary: string; before: string; after: string },
  ) => void;
  renderBlock: (
    blockId: string,
    opts: { framed: boolean },
  ) => ReactNode;
  onAnnotateCanvas: (
    anchor: AnnotationAnchor,
    point?: { x: number; y: number },
  ) => void;
}

export function extractReferencedBlockIds(layout: string): Set<string> {
  const ids = new Set<string>();
  const re = /<block\b[^>]*\bid\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s/>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(layout)) !== null) {
    const id = match[1] ?? match[2] ?? match[3];
    if (id) ids.add(id);
  }
  return ids;
}

export function HtmlLayoutRenderer({
  layout,
  scopeId,
  editMode = false,
  onUpdateLayout,
  renderBlock,
  onAnnotateCanvas,
}: HtmlLayoutRendererProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [selectionInfo, setSelectionInfo] = useState<{
    quote: string;
    point: { x: number; y: number };
  } | null>(null);

  const safeScopeId = scopeId.replace(/[^a-zA-Z0-9_-]/g, "");

  const parsed = useMemo(() => {
    const normalized = normalizeBlockTags(layout);
    const doc = new DOMParser().parseFromString(normalized, "text/html");
    const styleTexts: string[] = [];
    for (const styleEl of Array.from(doc.querySelectorAll("style"))) {
      if (styleEl.textContent) {
        styleTexts.push(sanitizeScopedCss(styleEl.textContent, safeScopeId));
      }
      styleEl.remove();
    }

    let keyCounter = 0;

    function convertNode(node: Node, nodePath: number[]): ReactNode {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.textContent;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        return null;
      }

      const el = node as Element;
      const tag = el.tagName.toLowerCase();

      if (tag === "block") {
        const blockId = el.getAttribute("id")?.trim();
        if (!blockId) return null;
        const framed =
          el.hasAttribute("framed") &&
          el.getAttribute("framed") !== "false";
        return (
          <div key={`block-${blockId}-${keyCounter++}`}>
            {renderBlock(blockId, { framed })}
          </div>
        );
      }

      if (!ALLOWED_TAGS.has(tag)) {
        return null;
      }

      const props: Record<string, unknown> = {
        key: `el-${keyCounter++}`,
      };

      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value;

        if (name.startsWith("on")) continue;
        if (name === "class") {
          props.className = value;
        } else if (name === "style") {
          props.style = parseSafeStyle(value);
        } else if (name === "colspan") {
          const n = Number(value);
          if (Number.isFinite(n)) props.colSpan = n;
        } else if (name === "rowspan") {
          const n = Number(value);
          if (Number.isFinite(n)) props.rowSpan = n;
        } else if (name === "open" && tag === "details") {
          props.open = value !== "false";
        } else if (name === "href" && tag === "a") {
          if (isSafeHref(value)) {
            props.href = value;
            if (!value.startsWith("#")) {
              props.target = "_blank";
              props.rel = "noopener noreferrer";
            }
          }
        } else if (
          name === "id" ||
          name === "title" ||
          name.startsWith("aria-") ||
          name.startsWith("data-")
        ) {
          props[name] = value;
        }
      }

      if (VOID_TAGS.has(tag)) {
        return createElement(tag, props);
      }

      const canEditInline =
        editMode && Boolean(onUpdateLayout) && isEditableTextElement(el);

      if (canEditInline) {
        const pathCopy = [...nodePath];
        const existingClass =
          typeof props.className === "string" ? props.className : "";
        props.className = `${existingClass} scratchpad-editable px-1 -mx-1`.trim();
        props.contentEditable = true;
        props.suppressContentEditableWarning = true;
        props.dangerouslySetInnerHTML = {
          __html: sanitizeInlineHtml(el.innerHTML),
        };
        props.onBlur = (e: React.FocusEvent<HTMLElement>) => {
          const nextHtml = e.currentTarget.innerHTML ?? "";
          const patched = patchLayoutNodeHtml(layout, pathCopy, nextHtml);
          if (patched && onUpdateLayout) {
            onUpdateLayout(patched.layout, {
              summary: `Edited <${tag}> text`,
              before: patched.before,
              after: patched.after,
            });
          }
        };
        props.onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        };
        return createElement(tag, props);
      }

      const children: ReactNode[] = [];
      const childList = Array.from(el.childNodes);
      for (let i = 0; i < childList.length; i++) {
        const rendered = convertNode(childList[i], [...nodePath, i]);
        if (rendered !== null && rendered !== undefined && rendered !== "") {
          children.push(rendered);
        }
      }

      return createElement(tag, props, ...children);
    }

    const bodyChildren = Array.from(doc.body.childNodes);
    const nodes = bodyChildren
      .map((child, idx) => convertNode(child, [idx]))
      .filter((n) => n !== null && n !== undefined);

    return {
      scopedCss: styleTexts.join("\n"),
      nodes,
    };
  }, [layout, safeScopeId, editMode, onUpdateLayout, renderBlock]);

  function captureSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !containerRef.current || sel.rangeCount === 0) {
      setSelectionInfo(null);
      return;
    }
    const anchorNode = sel.anchorNode;
    if (!anchorNode || !containerRef.current.contains(anchorNode)) {
      setSelectionInfo(null);
      return;
    }
    // Let blocks handle their own selections (e.g. markdown/code blocks)
    const parentEl =
      anchorNode.nodeType === Node.ELEMENT_NODE
        ? (anchorNode as Element)
        : anchorNode.parentElement;
    if (parentEl?.closest("[data-scratchpad-block]")) {
      setSelectionInfo(null);
      return;
    }
    const text = sel.toString().trim();
    if (text.length >= 2) {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      setSelectionInfo({
        quote: text.slice(0, 500),
        point: {
          x: rect.left + rect.width / 2,
          y: rect.bottom,
        },
      });
    } else {
      setSelectionInfo(null);
    }
  }

  return (
    <div
      ref={containerRef}
      data-scratchpad-canvas={safeScopeId}
      onMouseUp={captureSelection}
      onKeyUp={captureSelection}
      className="scratchpad-canvas space-y-3 text-sm leading-relaxed text-foreground"
    >
      {parsed.scopedCss && <style>{parsed.scopedCss}</style>}

      {selectionInfo && (
        <div
          style={{
            position: "fixed",
            left: Math.max(
              12,
              Math.min(
                (typeof window !== "undefined" ? window.innerWidth : 1200) - 240,
                selectionInfo.point.x - 90,
              ),
            ),
            top: Math.max(12, selectionInfo.point.y + 8),
            zIndex: 45,
          }}
          className="flex items-center gap-1.5 rounded-md border border-primary/50 bg-card px-2 py-1 text-xs shadow-lg"
        >
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-6 shrink-0 gap-1 px-2 text-[11px]"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const info = selectionInfo;
              setSelectionInfo(null);
              window.getSelection()?.removeAllRanges();
              onAnnotateCanvas({ kind: "quote", quote: info.quote }, info.point);
            }}
          >
            <Icon name="MessageSquarePlus" className="size-3" />
            Annotate quote
          </Button>
        </div>
      )}

      {parsed.nodes}
    </div>
  );
}
