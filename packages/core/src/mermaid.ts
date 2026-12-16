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

export type FlowchartDirection = "LR" | "RL" | "TD" | "TB" | "BT";

function findFlowchartHeaderLineIndex(lines: string[]): number {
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
    return /^(?:flowchart|graph)\s+(?:LR|RL|TD|TB|BT)\b/i.test(trimmed)
      ? i
      : -1;
  }
  return -1;
}

export function getFlowchartDirection(
  source: string,
): FlowchartDirection | null {
  const lines = source.split(/\r?\n/);
  const idx = findFlowchartHeaderLineIndex(lines);
  if (idx === -1) return null;
  const m = lines[idx].trim().match(/^(?:flowchart|graph)\s+(LR|RL|TD|TB|BT)\b/i);
  if (!m) return null;
  return m[1].toUpperCase() as FlowchartDirection;
}

/**
 * Rewrite a Mermaid flowchart/graph header direction to `TD` or `LR`.
 * When switching to vertical (`TD`), also flips inner `direction LR`/`RL`
 * subgraph directives to `direction TB` so nested pipelines don't stay wide.
 */
export function setFlowchartDirection(
  source: string,
  target: "TD" | "LR",
): string {
  const lines = source.split(/\r?\n/);
  const headerIdx = findFlowchartHeaderLineIndex(lines);
  if (headerIdx === -1) return source;

  lines[headerIdx] = lines[headerIdx].replace(
    /^(\s*(?:flowchart|graph)\s+)(?:LR|RL|TD|TB|BT)\b/i,
    `$1${target}`,
  );

  for (let i = headerIdx + 1; i < lines.length; i++) {
    if (target === "TD") {
      lines[i] = lines[i].replace(
        /^(\s*direction\s+)(?:LR|RL)\b/i,
        "$1TB",
      );
    } else {
      lines[i] = lines[i].replace(
        /^(\s*direction\s+)(?:TD|TB|BT)\b/i,
        "$1LR",
      );
    }
  }

  return lines.join("\n");
}

const EDGE_SPLIT_RE =
  /(?:<-->|<==>|o--o|x--x|-\.->|-\.-|==+>|==+|--+>|--+|<--|~~~)(?:\|[^|]*\|)?/;

function extractNodesFromSegment(segment: string): Array<{
  id: string;
  labelLen: number;
}> {
  const results: Array<{ id: string; labelLen: number }> = [];
  for (const rawPart of segment.split("&")) {
    const part = rawPart.trim();
    if (!part) continue;
    const idMatch = part.match(/^([A-Za-z_][A-Za-z0-9_-]*)/);
    if (!idMatch) continue;
    const id = idMatch[1];
    const rest = part.slice(id.length).trim();
    let labelLen = id.length;
    if (rest.length > 2) {
      // Strip outer delimiters & quotes and ignore HTML tags for rough width estimate
      const cleaned = rest
        .replace(/^[([{/\\@{"'`]+|[)\]}'"`]+$/g, "")
        .replace(/<br\s*\/?>/gi, "\n");
      const longestLine = cleaned
        .split("\n")
        .reduce((max, l) => Math.max(max, l.trim().length), 0);
      if (longestLine > 0) labelLen = longestLine;
    }
    results.push({ id, labelLen });
  }
  return results;
}

/**
 * Heuristic to detect overly wide horizontal (`LR`/`RL`) flowcharts that will
 * shrink to unreadable text in a narrow Scratchpad side panel.
 */
export function shouldAutoReflowFlowchartToVertical(source: string): boolean {
  const dir = getFlowchartDirection(source);
  if (dir !== "LR" && dir !== "RL") return false;

  const lines = source.split(/\r?\n/);
  const headerIdx = findFlowchartHeaderLineIndex(lines);
  if (headerIdx === -1) return false;

  const adj = new Map<string, Set<string>>();
  const labelLengths = new Map<string, number>();
  let subgraphCount = 0;

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith("%%")) continue;
    if (/^subgraph\b/i.test(trimmed)) {
      subgraphCount++;
      continue;
    }
    if (
      /^(?:end|direction|classDef|class|style|linkStyle|click)\b/i.test(trimmed)
    ) {
      continue;
    }

    // Normalize inline edge text like `-- label -->` to `-->` before splitting
    const normalized = trimmed.replace(/\s+--\s+[^-].*?\s+-->/g, " -->");
    const segments = normalized.split(EDGE_SPLIT_RE);
    const segmentNodes = segments.map((s) => extractNodesFromSegment(s));

    for (const nodes of segmentNodes) {
      for (const n of nodes) {
        const prev = labelLengths.get(n.id) ?? 0;
        if (n.labelLen > prev) labelLengths.set(n.id, n.labelLen);
        if (!adj.has(n.id)) adj.set(n.id, new Set());
      }
    }

    for (let s = 0; s < segmentNodes.length - 1; s++) {
      for (const from of segmentNodes[s]) {
        for (const to of segmentNodes[s + 1]) {
          if (from.id !== to.id) {
            adj.get(from.id)!.add(to.id);
          }
        }
      }
    }
  }

  // Compute longest simple directed path (in number of nodes)
  let maxChainNodes = 0;
  const memo = new Map<string, number>();

  function dfs(node: string, visiting: Set<string>): number {
    if (memo.has(node)) return memo.get(node)!;
    visiting.add(node);
    let best = 1;
    for (const next of adj.get(node) ?? []) {
      if (visiting.has(next)) continue;
      const cand = 1 + dfs(next, visiting);
      if (cand > best) best = cand;
    }
    visiting.delete(node);
    memo.set(node, best);
    return best;
  }

  for (const node of adj.keys()) {
    const len = dfs(node, new Set());
    if (len > maxChainNodes) maxChainNodes = len;
  }

  if (maxChainNodes >= 5) return true;

  const lengths = Array.from(labelLengths.values());
  const avgLabelLen =
    lengths.length > 0
      ? lengths.reduce((sum, n) => sum + n, 0) / lengths.length
      : 0;

  if (maxChainNodes >= 4 && avgLabelLen >= 28) return true;
  if (subgraphCount >= 2 && maxChainNodes >= 3 && labelLengths.size >= 6) {
    return true;
  }

  return false;
}
