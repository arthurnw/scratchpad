/**
 * Browser-safe best-effort sanitizer for Mermaid flowchart/graph diagrams.
 *
 * Intended as a fallback ONLY when `mermaid.render()` fails on the raw source.
 * Wraps unquoted flowchart node labels containing Mermaid-reserved characters
 * (e.g. `|`, `(`, `)`, `[`, `]`, `:`, `;`, `#`, `,`, `<`, `>`, `+`, `&`) in
 * double quotes so common LLM-generated labels like `brands[dim_brands<br/>+ BRAND|Unknown row]`
 * render cleanly instead of failing with a lexer/parse error.
 */

const SKIP_LINE_PREFIXES = [
  "%%",
  "flowchart ",
  "flowchart\t",
  "graph ",
  "graph\t",
  "classDef ",
  "class ",
  "style ",
  "linkStyle ",
  "click ",
  "direction ",
  "end",
];

// Longest-first node shape delimiters: [opener, possible closers]
const NODE_DELIMITERS: ReadonlyArray<[string, readonly string[]]> = [
  ["(((", [")))"]],
  ["[(", [")]"]],
  ["[[", ["]]"]],
  ["([", ["])"]],
  ["[/", ["/]", "\\]"]],
  ["[\\", ["\\]", "/]"]],
  ["((", ["))"]],
  ["{{", ["}}"]],
  ["[", ["]"]],
  ["(", [")"]],
  ["{", ["}"]],
];

const NEEDS_QUOTING_RE = /[|()[\]{}:;#<>+,&"'`]/;

function isFlowchartHeader(source: string): boolean {
  const lines = source.split(/\r?\n/);
  let inFrontmatter = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (i === 0 && trimmed === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === "---") inFrontmatter = false;
      continue;
    }
    if (trimmed.startsWith("%%")) continue;
    return /^(?:flowchart|graph)\b/i.test(trimmed);
  }
  return false;
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_]/.test(ch);
}

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_-]/.test(ch);
}

function findCloser(
  line: string,
  start: number,
  open: string,
  closers: readonly string[],
): { endIdx: number; closer: string } | null {
  // For multi-char delimiters, find the first matching closer
  if (open.length > 1) {
    let bestIdx = -1;
    let bestCloser = "";
    for (const closer of closers) {
      const idx = line.indexOf(closer, start);
      if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
        bestCloser = closer;
      }
    }
    return bestIdx === -1 ? null : { endIdx: bestIdx, closer: bestCloser };
  }

  // For single-char delimiters (`[`, `(`, `{`), respect nested pairs of the same char
  const closer = closers[0];
  let depth = 1;
  for (let i = start; i < line.length; i++) {
    const ch = line[i];
    if (ch === open) depth++;
    else if (ch === closer) {
      depth--;
      if (depth === 0) return { endIdx: i, closer };
    }
  }
  return null;
}

function sanitizeFlowchartLine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return line;
  if (
    SKIP_LINE_PREFIXES.some(
      (prefix) => trimmed === prefix.trim() || trimmed.startsWith(prefix),
    )
  ) {
    return line;
  }

  let out = "";
  let i = 0;
  let afterEdge = false;

  while (i < line.length) {
    const ch = line[i];

    // Preserve quoted strings verbatim
    if (ch === '"') {
      const end = line.indexOf('"', i + 1);
      if (end === -1) {
        out += line.slice(i);
        break;
      }
      out += line.slice(i, end + 1);
      i = end + 1;
      afterEdge = false;
      continue;
    }

    // Preserve edge labels `-->|label|` verbatim
    if (afterEdge && ch === "|") {
      const end = line.indexOf("|", i + 1);
      if (end === -1) {
        out += line.slice(i);
        break;
      }
      out += line.slice(i, end + 1);
      i = end + 1;
      afterEdge = false;
      continue;
    }

    // Detect edge arrows (`-->`, `---`, `-.->`, `==>`, `~~~`, `<-->`, `o--o`, `x--x`)
    const edgeMatch = line
      .slice(i)
      .match(/^(?:<-->|<==>|o--o|x--x|-\.->|-\.-|==+>|==+|--+>|--+|<--|~~~)/);
    if (edgeMatch) {
      out += edgeMatch[0];
      i += edgeMatch[0].length;
      afterEdge = true;
      continue;
    }

    if (/\s/.test(ch)) {
      out += ch;
      i++;
      continue;
    }

    // Scan identifier possibly followed by a node label delimiter
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < line.length && isIdentChar(line[j])) j++;
      const ident = line.slice(i, j);
      afterEdge = false;

      // Don't touch Mermaid v11+ `id@{ ... }` shape syntax
      if (line.slice(j, j + 2) === "@{") {
        out += ident;
        i = j;
        continue;
      }

      let matched = false;
      for (const [open, closers] of NODE_DELIMITERS) {
        if (!line.startsWith(open, j)) continue;
        const innerStart = j + open.length;
        const found = findCloser(line, innerStart, open, closers);
        if (!found) continue;

        const inner = line.slice(innerStart, found.endIdx);
        const trimmedInner = inner.trim();
        const alreadyQuoted =
          trimmedInner.length >= 2 &&
          trimmedInner.startsWith('"') &&
          trimmedInner.endsWith('"');

        if (!alreadyQuoted && inner.length > 0 && NEEDS_QUOTING_RE.test(inner)) {
          const escaped = inner.replace(/"/g, "&quot;");
          out += `${ident}${open}"${escaped}"${found.closer}`;
        } else {
          out += line.slice(i, found.endIdx + found.closer.length);
        }
        i = found.endIdx + found.closer.length;
        matched = true;
        break;
      }

      if (!matched) {
        out += ident;
        i = j;
      }
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

export function sanitizeMermaidSource(source: string): string {
  if (!isFlowchartHeader(source)) return source;
  return source
    .split(/\r?\n/)
    .map((line) => sanitizeFlowchartLine(line))
    .join("\n");
}
