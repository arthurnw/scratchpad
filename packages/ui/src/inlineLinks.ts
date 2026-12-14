import { isSafeLinkHref } from "./sanitize.ts";

export type InlineLinkSegment =
  | { type: "text"; text: string }
  | {
      type: "link";
      label: string;
      href: string;
      title?: string;
      external: boolean;
    };

function cleanHref(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
}

function isExternalHref(href: string): boolean {
  const lower = href.toLowerCase();
  return lower.startsWith("https://") || lower.startsWith("http://");
}

function parseMarkdownLinkAt(
  text: string,
  start: number,
): {
  label: string;
  href: string;
  title?: string;
  end: number;
} | null {
  if (text[start] !== "[") return null;

  // Parse [label], supporting escaped \] and balanced nested [...]
  let i = start + 1;
  let bracketDepth = 1;
  let label = "";
  while (i < text.length && bracketDepth > 0) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") return null;
    if (ch === "\\" && i + 1 < text.length) {
      const next = text[i + 1];
      if (next === "[" || next === "]" || next === "\\") {
        label += next;
        i += 2;
        continue;
      }
    }
    if (ch === "[") {
      bracketDepth += 1;
      label += ch;
    } else if (ch === "]") {
      bracketDepth -= 1;
      if (bracketDepth > 0) label += ch;
    } else {
      label += ch;
    }
    i += 1;
  }
  if (bracketDepth !== 0) return null;
  if (label.trim().length === 0) return null;
  if (text[i] !== "(") return null;

  // Parse (destination [optional "title" or 'title'])
  i += 1; // skip "("
  while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;
  if (i >= text.length) return null;

  let href = "";
  if (text[i] === "<") {
    i += 1;
    const hrefStart = i;
    while (i < text.length && text[i] !== ">") {
      if (text[i] === "\n" || text[i] === "\r") return null;
      i += 1;
    }
    if (i >= text.length || text[i] !== ">") return null;
    href = text.slice(hrefStart, i);
    i += 1; // skip ">"
  } else {
    const hrefStart = i;
    let parenDepth = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") break;
      if (ch === "(") {
        parenDepth += 1;
      } else if (ch === ")") {
        if (parenDepth === 0) break;
        parenDepth -= 1;
      }
      i += 1;
    }
    href = text.slice(hrefStart, i);
  }

  while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;

  let title: string | undefined;
  if (i < text.length && (text[i] === '"' || text[i] === "'")) {
    const quote = text[i];
    i += 1;
    let titleBuf = "";
    while (i < text.length && text[i] !== quote) {
      if (text[i] === "\n" || text[i] === "\r") return null;
      if (text[i] === "\\" && i + 1 < text.length) {
        titleBuf += text[i + 1];
        i += 2;
        continue;
      }
      titleBuf += text[i];
      i += 1;
    }
    if (i >= text.length || text[i] !== quote) return null;
    i += 1; // skip closing quote
    title = titleBuf;
    while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;
  }

  if (i >= text.length || text[i] !== ")") return null;

  const normalizedHref = cleanHref(href);
  if (!normalizedHref || !isSafeLinkHref(normalizedHref)) return null;

  return {
    label,
    href: normalizedHref,
    ...(title !== undefined ? { title } : {}),
    end: i + 1,
  };
}

function countChar(str: string, ch: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === ch) count += 1;
  }
  return count;
}

function parseBareUrlAt(
  text: string,
  start: number,
): { href: string; end: number } | null {
  const slice = text.slice(start, start + 8).toLowerCase();
  const schemeLen = slice.startsWith("https://")
    ? 8
    : slice.startsWith("http://")
      ? 7
      : 0;
  if (schemeLen === 0) return null;

  if (start > 0 && /[a-z0-9]/i.test(text[start - 1])) {
    return null;
  }

  let end = start + schemeLen;
  while (end < text.length && !/[\s<>"'`]/.test(text[end])) {
    end += 1;
  }

  let candidate = text.slice(start, end);
  while (candidate.length > schemeLen) {
    const last = candidate[candidate.length - 1];
    if (/[.,;:!?]/.test(last)) {
      candidate = candidate.slice(0, -1);
    } else if (
      last === ")" &&
      countChar(candidate, ")") > countChar(candidate, "(")
    ) {
      candidate = candidate.slice(0, -1);
    } else if (
      last === "]" &&
      countChar(candidate, "]") > countChar(candidate, "[")
    ) {
      candidate = candidate.slice(0, -1);
    } else if (
      last === "}" &&
      countChar(candidate, "}") > countChar(candidate, "{")
    ) {
      candidate = candidate.slice(0, -1);
    } else {
      break;
    }
  }

  if (candidate.length <= schemeLen) return null;
  if (!isSafeLinkHref(candidate)) return null;

  return {
    href: candidate,
    end: start + candidate.length,
  };
}

/**
 * Parse Markdown inline links (`[label](url)`) and bare `http(s)://` URLs
 * inside a plain-text string without triggering block-level Markdown formatting.
 */
export function parseInlineLinks(text: string): InlineLinkSegment[] {
  if (!text) return [];
  if (!text.includes("](") && !/https?:\/\//i.test(text)) {
    return [{ type: "text", text }];
  }

  const segments: InlineLinkSegment[] = [];
  let textStart = 0;
  let i = 0;

  const flushText = (upTo: number) => {
    if (upTo > textStart) {
      segments.push({ type: "text", text: text.slice(textStart, upTo) });
    }
  };

  while (i < text.length) {
    if (text[i] === "[") {
      const mdLink = parseMarkdownLinkAt(text, i);
      if (mdLink) {
        flushText(i);
        segments.push({
          type: "link",
          label: mdLink.label,
          href: mdLink.href,
          ...(mdLink.title !== undefined ? { title: mdLink.title } : {}),
          external: isExternalHref(mdLink.href),
        });
        i = mdLink.end;
        textStart = i;
        continue;
      }
    } else if (text[i] === "h" || text[i] === "H") {
      const bare = parseBareUrlAt(text, i);
      if (bare) {
        flushText(i);
        segments.push({
          type: "link",
          label: bare.href,
          href: bare.href,
          external: true,
        });
        i = bare.end;
        textStart = i;
        continue;
      }
    }
    i += 1;
  }

  flushText(text.length);
  return segments;
}

/**
 * Render inline link syntax as plain display text (e.g. for sorting or row labels).
 */
export function inlineLinksToPlainText(text: string): string {
  const segments = parseInlineLinks(text);
  if (segments.length === 1 && segments[0].type === "text") {
    return text;
  }
  return segments
    .map((seg) => (seg.type === "link" ? seg.label : seg.text))
    .join("");
}
