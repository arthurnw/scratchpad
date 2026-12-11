const MARKDOWN_ALLOWED_TAGS = new Set([
  "p",
  "br",
  "hr",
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
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "a",
  "img",
  "span",
  "div",
  "details",
  "summary",
  "input",
]);

const DROP_SUBTREE_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "applet",
  "svg",
  "math",
  "template",
  "noscript",
  "textarea",
  "title",
  "xmp",
  "head",
  "link",
  "meta",
  "base",
  "form",
]);

const VOID_TAGS = new Set(["br", "hr", "img", "input"]);

const SAFE_RASTER_DATA_IMAGE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i;

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function normalizeUrlForCheck(url: string): string {
  // Strip ASCII control characters and leading/trailing whitespace that browsers ignore in schemes
  // eslint-disable-next-line no-control-regex
  return url.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
}

export function isSafeLinkHref(href: string): boolean {
  const clean = normalizeUrlForCheck(href);
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("#")
  ) {
    return true;
  }
  // Allow root-relative paths, but not protocol-relative URLs (`//evil.com`)
  return clean.startsWith("/") && !clean.startsWith("//");
}

function isSafeImageSrc(src: string): boolean {
  const clean = normalizeUrlForCheck(src);
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    SAFE_RASTER_DATA_IMAGE.test(clean)
  ) {
    return true;
  }
  return clean.startsWith("/") && !clean.startsWith("//");
}

/**
 * Sanitize HTML produced from Markdown (e.g. `marked.parse`) before injecting
 * via `dangerouslySetInnerHTML`. Uses a strict tag and attribute allowlist.
 */
export function sanitizeMarkdownHtml(rawHtml: string): string {
  if (!rawHtml) return "";
  if (typeof DOMParser === "undefined") {
    return escapeHtmlText(rawHtml);
  }
  const doc = new DOMParser().parseFromString(rawHtml, "text/html");

  function serializeNode(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtmlText(node.textContent ?? "");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return "";
    }
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (DROP_SUBTREE_TAGS.has(tag)) {
      return "";
    }

    const inner = Array.from(el.childNodes).map(serializeNode).join("");

    if (!MARKDOWN_ALLOWED_TAGS.has(tag)) {
      return inner;
    }

    if (tag === "input") {
      if ((el.getAttribute("type") ?? "").toLowerCase() !== "checkbox") {
        return "";
      }
      const checked = el.hasAttribute("checked") ? " checked" : "";
      return `<input type="checkbox"${checked} disabled>`;
    }

    const attrs: string[] = [];

    if (tag === "a") {
      const href = el.getAttribute("href") ?? "";
      if (isSafeLinkHref(href)) {
        const cleanHref = normalizeUrlForCheck(href);
        attrs.push(`href="${escapeHtmlAttr(cleanHref)}"`);
        if (
          cleanHref.toLowerCase().startsWith("https://") ||
          cleanHref.toLowerCase().startsWith("http://")
        ) {
          attrs.push('target="_blank"', 'rel="noopener noreferrer"');
        }
      }
      const title = el.getAttribute("title");
      if (title) attrs.push(`title="${escapeHtmlAttr(title)}"`);
    } else if (tag === "img") {
      const src = el.getAttribute("src") ?? "";
      if (!isSafeImageSrc(src)) return "";
      attrs.push(`src="${escapeHtmlAttr(normalizeUrlForCheck(src))}"`);
      const alt = el.getAttribute("alt");
      if (alt !== null) attrs.push(`alt="${escapeHtmlAttr(alt)}"`);
      const title = el.getAttribute("title");
      if (title) attrs.push(`title="${escapeHtmlAttr(title)}"`);
      const width = el.getAttribute("width");
      if (width && /^\d+$/.test(width)) attrs.push(`width="${width}"`);
      const height = el.getAttribute("height");
      if (height && /^\d+$/.test(height)) attrs.push(`height="${height}"`);
    } else {
      const cls = el.getAttribute("class");
      if (cls) attrs.push(`class="${escapeHtmlAttr(cls)}"`);
      const title = el.getAttribute("title");
      if (title) attrs.push(`title="${escapeHtmlAttr(title)}"`);
      if (tag === "td" || tag === "th") {
        const align = el.getAttribute("align")?.toLowerCase();
        if (align && ["left", "center", "right"].includes(align)) {
          attrs.push(`align="${align}"`);
        }
        const colspan = el.getAttribute("colspan");
        if (colspan && /^\d+$/.test(colspan)) attrs.push(`colspan="${colspan}"`);
        const rowspan = el.getAttribute("rowspan");
        if (rowspan && /^\d+$/.test(rowspan)) attrs.push(`rowspan="${rowspan}"`);
      } else if (tag === "ol") {
        const start = el.getAttribute("start");
        if (start && /^\d+$/.test(start)) attrs.push(`start="${start}"`);
      } else if (tag === "details" && el.hasAttribute("open")) {
        attrs.push("open");
      }
    }

    const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
    if (VOID_TAGS.has(tag)) {
      return `<${tag}${attrStr}>`;
    }
    return `<${tag}${attrStr}>${inner}</${tag}>`;
  }

  return Array.from(doc.body.childNodes).map(serializeNode).join("");
}

const SVG_FORBIDDEN_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "applet",
  "audio",
  "video",
  "link",
  "meta",
  "base",
  "form",
  "animate",
  "set",
  "handler",
]);

const UNSAFE_SVG_URL = /^(?:javascript|vbscript|data:\s*text\/html|data:\s*application\/)/i;
const UNSAFE_CSS = /(?:@import|expression\s*\(|javascript:|behavior\s*:)/i;

/**
 * Sanitize a pre-rendered SVG string (such as Mermaid diagram output) before
 * injecting it into the DOM.
 */
export function sanitizeSvg(rawSvg: string): string {
  if (!rawSvg) return "";
  if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
    return "";
  }
  const doc = new DOMParser().parseFromString(rawSvg, "image/svg+xml");
  if (doc.querySelector("parsererror")) {
    return "";
  }
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg") {
    return "";
  }

  function cleanElement(el: Element) {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (SVG_FORBIDDEN_TAGS.has(tag)) {
        child.remove();
        continue;
      }
      if (tag === "style" && child.textContent) {
        child.textContent = child.textContent
          .replace(/@import[^;]*;?/gi, "")
          .replace(/expression\s*\([^)]*\)/gi, "")
          .replace(/javascript:/gi, "")
          .replace(/behavior\s*:[^;]*;?/gi, "");
      }
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        const val = normalizeUrlForCheck(attr.value);
        if (name.startsWith("on")) {
          child.removeAttribute(attr.name);
        } else if (
          name === "href" ||
          name === "xlink:href" ||
          name === "src" ||
          name === "action" ||
          name === "formaction"
        ) {
          if (UNSAFE_SVG_URL.test(val)) {
            child.removeAttribute(attr.name);
          }
        } else if (name === "style" && UNSAFE_CSS.test(val)) {
          child.removeAttribute(attr.name);
        }
      }
      cleanElement(child);
    }
  }

  // Strip unsafe attributes from root <svg> too
  for (const attr of Array.from(root.attributes)) {
    const name = attr.name.toLowerCase();
    if (name.startsWith("on")) {
      root.removeAttribute(attr.name);
    }
  }
  cleanElement(root);

  return new XMLSerializer().serializeToString(root);
}
