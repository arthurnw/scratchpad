import type {
  ScratchpadBlock,
  ScratchpadDocument,
  ScratchpadPrefs,
} from "./schema.ts";

export interface ScratchpadExportSnapshot {
  version: 1;
  exportedAt: string;
  doc: ScratchpadDocument;
  prefs: ScratchpadPrefs;
  /** Map of relative note-image paths -> data: URLs */
  noteImages: Record<string, string>;
  /** Pre-rendered diagram SVGs keyed by blockId so exported HTML needs zero Mermaid JS */
  renderedDiagrams?: Record<string, string>;
}

export interface ExportResolvers {
  readSnippet?: (
    path: string,
    from?: number,
    to?: number,
  ) => Promise<string | null>;
  readImageDataUrl?: (src: string) => Promise<string | null>;
  readNoteImageDataUrl?: (relPath: string) => Promise<string | null>;
  includeAnnotations?: boolean;
  renderedDiagrams?: Record<string, string>;
  /** Export only a single sub-tab page by id */
  pageId?: string;
  /** Export only a single block by id */
  blockId?: string;
}

function isRemoteOrDataUrl(src: string): boolean {
  return (
    src.startsWith("https://") ||
    src.startsWith("http://") ||
    src.startsWith("data:")
  );
}

export async function buildPortableSnapshot(
  rawDoc: ScratchpadDocument,
  prefs: ScratchpadPrefs,
  resolvers: ExportResolvers = {},
): Promise<ScratchpadExportSnapshot> {
  // Optional scoping to a single sub-tab page or single block
  let doc = rawDoc;
  if (resolvers.blockId) {
    const target = rawDoc.blocks.find((b) => b.id === resolvers.blockId);
    if (target) {
      doc = {
        ...rawDoc,
        title: target.title ? `${rawDoc.title} — ${target.title}` : rawDoc.title,
        layout: undefined,
        pages: undefined,
        blocks: [target],
        annotations: rawDoc.annotations.filter((a) => a.blockId === target.id),
      };
    }
  } else if (resolvers.pageId && rawDoc.pages) {
    const page = rawDoc.pages.find((p) => p.id === resolvers.pageId);
    if (page) {
      const idSet = new Set(page.blockIds);
      doc = {
        ...rawDoc,
        title: `${rawDoc.title} — ${page.title}`,
        layout: page.layout,
        pages: undefined,
        blocks: rawDoc.blocks.filter((b) => idSet.has(b.id)),
        annotations: rawDoc.annotations.filter(
          (a) => a.blockId === "__canvas__" || idSet.has(a.blockId),
        ),
      };
    }
  }

  const blocks: ScratchpadBlock[] = [];

  for (const block of doc.blocks) {
    if (block.type === "code" && block.content === undefined && block.path && resolvers.readSnippet) {
      const content = await resolvers.readSnippet(block.path, block.from, block.to);
      blocks.push(content !== null ? { ...block, content } : block);
    } else if (block.type === "code_tour" && resolvers.readSnippet) {
      const nextSteps = [];
      for (const step of block.steps) {
        if (step.files && step.files.length > 0) {
          const nextFiles = [];
          for (const f of step.files) {
            if (f.content === undefined && !f.patch) {
              const content = await resolvers.readSnippet(f.path, f.from, f.to);
              nextFiles.push(content !== null ? { ...f, content } : f);
            } else {
              nextFiles.push(f);
            }
          }
          nextSteps.push({ ...step, files: nextFiles });
        } else if (step.path && step.content === undefined && !step.patch) {
          const content = await resolvers.readSnippet(step.path, step.from, step.to);
          nextSteps.push(content !== null ? { ...step, content } : step);
        } else {
          nextSteps.push(step);
        }
      }
      blocks.push({ ...block, steps: nextSteps });
    } else if (block.type === "image" && !isRemoteOrDataUrl(block.src) && resolvers.readImageDataUrl) {
      const dataUrl = await resolvers.readImageDataUrl(block.src);
      blocks.push(dataUrl ? { ...block, src: dataUrl } : block);
    } else if (block.type === "compare" && resolvers.readImageDataUrl) {
      const beforeSrc = isRemoteOrDataUrl(block.beforeSrc)
        ? block.beforeSrc
        : (await resolvers.readImageDataUrl(block.beforeSrc)) ?? block.beforeSrc;
      const afterSrc = isRemoteOrDataUrl(block.afterSrc)
        ? block.afterSrc
        : (await resolvers.readImageDataUrl(block.afterSrc)) ?? block.afterSrc;
      blocks.push({ ...block, beforeSrc, afterSrc });
    } else {
      blocks.push(block);
    }
  }

  const includeAnnotations = resolvers.includeAnnotations ?? true;
  const annotations = includeAnnotations ? doc.annotations : [];
  const noteImages: Record<string, string> = {};

  if (includeAnnotations && resolvers.readNoteImageDataUrl) {
    for (const note of annotations) {
      for (const imgPath of note.images ?? []) {
        if (!noteImages[imgPath]) {
          const dataUrl = await resolvers.readNoteImageDataUrl(imgPath);
          if (dataUrl) noteImages[imgPath] = dataUrl;
        }
      }
      for (const rep of note.replies ?? []) {
        for (const imgPath of rep.images ?? []) {
          if (!noteImages[imgPath]) {
            const dataUrl = await resolvers.readNoteImageDataUrl(imgPath);
            if (dataUrl) noteImages[imgPath] = dataUrl;
          }
        }
      }
    }
  }

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    doc: {
      ...doc,
      blocks,
      annotations,
      pendingEdits: [],
    },
    prefs,
    noteImages,
    ...(resolvers.renderedDiagrams &&
    Object.keys(resolvers.renderedDiagrams).length > 0
      ? { renderedDiagrams: resolvers.renderedDiagrams }
      : {}),
  };
}

export function renderExportHtml(
  templateHtml: string,
  snapshot: ScratchpadExportSnapshot,
): string {
  const safeJson = JSON.stringify(snapshot)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const safeTitle = snapshot.doc.title
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const dataTag = `<script id="__SCRATCHPAD_SNAPSHOT__" type="application/json">${safeJson}</script>`;

  // Use replacer functions so `$&`, `$'`, `$$` in JSON or titles are never interpreted as replacement patterns
  let out = templateHtml.replace(
    /<title>[^<]*<\/title>/i,
    () => `<title>${safeTitle} — Scratchpad</title>`,
  );
  if (out.includes("<!--SCRATCHPAD_SNAPSHOT-->")) {
    out = out.replace("<!--SCRATCHPAD_SNAPSHOT-->", () => dataTag);
  } else {
    out = out.replace("</head>", () => `${dataTag}</head>`);
  }
  return out;
}

export function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "scratchpad"}.html`;
}
