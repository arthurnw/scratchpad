import {
  forEachBlock,
  type AnnotationAnchor,
  type ChoiceQuestion,
  type ScratchpadBlock,
  type ScratchpadDocument,
  type ScratchpadPage,
  type ScratchpadPendingEdit,
} from "./schema.ts";

export interface PageOpenActionCounts {
  openChoices: number;
  openAnnotations: number;
  total: number;
}

function buildAllBlocksMap(blocks: readonly ScratchpadBlock[]): Map<string, ScratchpadBlock> {
  const map = new Map<string, ScratchpadBlock>();
  forEachBlock(blocks, (b) => {
    map.set(b.id, b);
  });
  return map;
}

export function getPageOpenActionCounts(
  doc: ScratchpadDocument,
  page: ScratchpadPage,
): PageOpenActionCounts {
  const topById = new Map(doc.blocks.map((b) => [b.id, b]));
  const pageBlockIds = new Set<string>(page.blockIds);
  let openChoices = 0;
  for (const id of page.blockIds) {
    const block = topById.get(id);
    if (!block) continue;
    forEachBlock([block], (b) => {
      pageBlockIds.add(b.id);
      if (b.type === "choices") {
        for (const q of b.questions) {
          if (formatChoicePicks(q).length === 0) {
            openChoices += 1;
          }
        }
      }
    });
  }
  const openAnnotations = doc.annotations.filter(
    (a) =>
      !a.resolved &&
      (pageBlockIds.has(a.blockId) ||
        (a.blockId === "__canvas__" &&
          a.anchor?.kind === "rect" &&
          a.anchor.pageId === page.id)),
  ).length;
  return {
    openChoices,
    openAnnotations,
    total: openChoices + openAnnotations,
  };
}

export function formatCompactOutline(doc: ScratchpadDocument): string {
  const blocksById = new Map(doc.blocks.map((b) => [b.id, b]));
  const pages = doc.pages ?? [];

  const totalCollapsed = doc.blocks.filter((b) => b.collapsed).length;
  let totalOpenChoices = 0;
  forEachBlock(doc.blocks, (b) => {
    if (b.type === "choices") {
      totalOpenChoices += b.questions.filter(
        (q) => formatChoicePicks(q).length === 0,
      ).length;
    }
  });
  const totalOpenNotes = doc.annotations.filter((a) => !a.resolved).length;
  const totalPendingEdits = (doc.pendingEdits ?? []).length;

  const headerParts = [
    `rev ${doc.revision}`,
    `${doc.blocks.length} block${doc.blocks.length === 1 ? "" : "s"}`,
  ];
  if (pages.length > 0) {
    headerParts.push(`${pages.length} tab${pages.length === 1 ? "" : "s"}`);
  }
  if (totalCollapsed > 0) {
    headerParts.push(`${totalCollapsed} collapsed`);
  }
  if (totalOpenChoices > 0) {
    headerParts.push(
      `${totalOpenChoices} open choice${totalOpenChoices === 1 ? "" : "s"}`,
    );
  }
  if (totalOpenNotes > 0) {
    headerParts.push(
      `${totalOpenNotes} open note${totalOpenNotes === 1 ? "" : "s"}`,
    );
  }
  if (totalPendingEdits > 0) {
    headerParts.push(
      `${totalPendingEdits} pending edit${totalPendingEdits === 1 ? "" : "s"}`,
    );
  }

  if (pages.length === 0) {
    return `Canvas (${headerParts.join(", ")})`;
  }

  const assignedIds = new Set<string>();
  const tabSummaries = pages.map((page) => {
    const existingBlocks = page.blockIds
      .map((id) => blocksById.get(id))
      .filter((b): b is ScratchpadBlock => Boolean(b));
    for (const b of existingBlocks) assignedIds.add(b.id);
    const collapsed = existingBlocks.filter((b) => b.collapsed).length;
    const { openChoices, openAnnotations } = getPageOpenActionCounts(doc, page);
    const parts = [
      `${existingBlocks.length} block${existingBlocks.length === 1 ? "" : "s"}`,
    ];
    if (collapsed > 0) parts.push(`${collapsed} collapsed`);
    if (openChoices > 0) {
      parts.push(
        `${openChoices} open choice${openChoices === 1 ? "" : "s"}`,
      );
    }
    if (openAnnotations > 0) {
      parts.push(
        `${openAnnotations} open note${openAnnotations === 1 ? "" : "s"}`,
      );
    }
    return `${page.title} (${parts.join(", ")})`;
  });

  const unassignedCount = doc.blocks.filter(
    (b) => !assignedIds.has(b.id),
  ).length;
  if (unassignedCount > 0) {
    tabSummaries.push(`${unassignedCount} unassigned`);
  }

  return `Canvas (${headerParts.join(", ")}): ${tabSummaries.join(" · ")}`;
}

export function formatChoicePicks(question: ChoiceQuestion): string[] {
  const labelById = new Map(question.options.map((o) => [o.id, o.label]));
  const picks = question.selectedIds.map((id) => labelById.get(id) ?? id);
  const other = question.otherText?.trim();
  if (other) {
    picks.push(`Other: ${other}`);
  }
  return picks;
}

export function formatAnchorLabel(anchor?: AnnotationAnchor): string | null {
  if (!anchor || anchor.kind === "block") return null;
  switch (anchor.kind) {
    case "quote": {
      const trimmed = anchor.quote.replace(/\s+/g, " ").trim();
      const clipped = trimmed.length > 72 ? `${trimmed.slice(0, 72)}…` : trimmed;
      return `“${clipped}”`;
    }
    case "item":
      return anchor.label ? `Item: ${anchor.label}` : `Item #${anchor.itemId}`;
    case "row":
      return anchor.label
        ? `Row ${anchor.rowIndex + 1}: ${anchor.label}`
        : `Row ${anchor.rowIndex + 1}`;
    case "lines":
      return anchor.start === anchor.end
        ? `Line ${anchor.start}`
        : `Lines ${anchor.start}–${anchor.end}`;
    case "point":
      return `Pin (${Math.round(anchor.x)}%, ${Math.round(anchor.y)}%)`;
    case "rect": {
      const coords = `Area (${Math.round(anchor.x)}%, ${Math.round(anchor.y)}%, ${Math.round(anchor.width)}×${Math.round(anchor.height)}%)`;
      if (anchor.excerpt) {
        const trimmed = anchor.excerpt.replace(/\s+/g, " ").trim();
        const clipped =
          trimmed.length > 96 ? `${trimmed.slice(0, 96)}…` : trimmed;
        return `${coords}: “${clipped}”`;
      }
      return coords;
    }
  }
}

export function blockLabel(block: ScratchpadBlock | undefined, blockId: string): string {
  if (blockId === "__canvas__") return "Document";
  if (!block) return `Removed block (${blockId})`;
  if (block.title) return `${block.title} (${block.id})`;
  return `${block.type} (${block.id})`;
}

export function formatTextDiffSnippet(
  before: string,
  after: string,
  maxSnippet = 140,
): string {
  const a = before.replace(/\s+/g, " ").trim();
  const b = after.replace(/\s+/g, " ").trim();
  if (a === b) return "";

  if (a.length <= maxSnippet && b.length <= maxSnippet) {
    return ` (“${a}” → “${b}”)`;
  }

  // Find longest common prefix
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix++;
  }
  // Find longest common suffix (non-overlapping with prefix)
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const ctx = 24;
  const start = Math.max(0, prefix - ctx);
  const aEnd = Math.min(a.length, a.length - suffix + ctx);
  const bEnd = Math.min(b.length, b.length - suffix + ctx);

  const aSlice = `${start > 0 ? "…" : ""}${a.slice(start, aEnd).slice(0, maxSnippet)}${aEnd < a.length ? "…" : ""}`;
  const bSlice = `${start > 0 ? "…" : ""}${b.slice(start, bEnd).slice(0, maxSnippet)}${bEnd < b.length ? "…" : ""}`;
  return ` (“${aSlice}” → “${bSlice}”)`;
}

export function formatSingleEditForChat(
  title: string,
  edit: Pick<ScratchpadPendingEdit, "target" | "summary" | "before" | "after">,
): string {
  const diff =
    edit.before !== undefined && edit.after !== undefined
      ? formatTextDiffSnippet(edit.before, edit.after)
      : "";
  return `Updated Scratchpad "${title}" — [${edit.target}] ${edit.summary}${diff}`;
}

/**
 * Whether an annotation currently has an unsent / unread user message waiting
 * for the agent (excludes resolved notes, agent-authored notes without a user
 * follow-up, notes the agent already replied to, and notes already sent/read).
 */
export function isAnnotationPendingForAgent(
  doc: Pick<ScratchpadDocument, "revision" | "lastAgentReadRevision">,
  annotation: ScratchpadDocument["annotations"][number],
): boolean {
  if (annotation.resolved) return false;
  if (annotation.pendingForAgent !== undefined) {
    return annotation.pendingForAgent;
  }
  const replies = annotation.replies ?? [];
  const lastAuthor =
    replies.length > 0 ? replies[replies.length - 1].author : annotation.author;
  if (lastAuthor !== "user") return false;
  return (doc.lastAgentReadRevision ?? 0) < doc.revision;
}

export function getPendingAnnotationsForAgent(
  doc: ScratchpadDocument,
): ScratchpadDocument["annotations"] {
  return doc.annotations.filter((a) => isAnnotationPendingForAgent(doc, a));
}

export function countPendingUserUpdates(doc: ScratchpadDocument): number {
  return (doc.pendingEdits ?? []).length + getPendingAnnotationsForAgent(doc).length;
}

export function formatAnnotationsForChat(
  doc: ScratchpadDocument,
  onlyUnresolved = true,
): string {
  const blocksById = buildAllBlocksMap(doc.blocks);
  const edits = doc.pendingEdits ?? [];
  const pendingNotes = getPendingAnnotationsForAgent(doc);
  const notes = onlyUnresolved
    ? pendingNotes.length > 0 || edits.length > 0
      ? pendingNotes
      : doc.annotations.filter((a) => !a.resolved)
    : doc.annotations;

  const lines: string[] = [];
  lines.push(`Updates from Scratchpad "${doc.title}":`);

  if (edits.length > 0) {
    if (notes.length > 0) {
      lines.push("");
      lines.push(`### Edits (${edits.length})`);
    }
    for (const edit of edits) {
      const diff =
        edit.before !== undefined && edit.after !== undefined
          ? formatTextDiffSnippet(edit.before, edit.after)
          : "";
      lines.push(`- [${edit.target}] ${edit.summary}${diff}`);
    }
  }

  if (notes.length > 0) {
    if (edits.length > 0) {
      lines.push("");
      lines.push(`### Notes (${notes.length})`);
    }
    for (const note of notes) {
      const target = blockLabel(blocksById.get(note.blockId), note.blockId);
      const anchor = formatAnchorLabel(note.anchor);
      const prefix = anchor ? `[${target} — ${anchor}]` : `[${target}]`;
      const imgSuffix =
        note.images && note.images.length > 0
          ? ` (${note.images.length} screenshot${note.images.length === 1 ? "" : "s"}: ${note.images.join(", ")})`
          : "";
      lines.push(`- (${note.id}) ${prefix} ${note.body}${imgSuffix}`);
      for (const rep of note.replies ?? []) {
        const repImgs =
          rep.images && rep.images.length > 0
            ? ` (${rep.images.length} screenshot${rep.images.length === 1 ? "" : "s"}: ${rep.images.join(", ")})`
            : "";
        lines.push(`  - [${rep.author} reply] ${rep.body}${repImgs}`);
      }
    }
  }

  // Include interactive selections and checklist status if not already covered in pendingEdits
  const editedTargets = new Set(edits.map((e) => e.target));
  forEachBlock(doc.blocks, (block) => {
    if (
      block.type === "decision" &&
      block.selectedOptionId &&
      !editedTargets.has(`decision (${block.id})`)
    ) {
      const opt = block.options.find((o) => o.id === block.selectedOptionId);
      if (opt) {
        lines.push(
          `- [${blockLabel(block, block.id)}] Selected option: ${opt.name}`,
        );
      }
    } else if (
      block.type === "choices" &&
      !editedTargets.has(`choices (${block.id})`)
    ) {
      for (const q of block.questions) {
        const picks = formatChoicePicks(q);
        if (picks.length > 0) {
          lines.push(
            `- [${blockLabel(block, block.id)} — ${q.question}] Picked: ${picks.join(", ")}`,
          );
        }
      }
    } else if (
      block.type === "checklist" &&
      notes.length === 0 &&
      edits.length === 0
    ) {
      const done = block.items.filter((i) => i.status === "done");
      if (done.length > 0) {
        lines.push(
          `- [${blockLabel(block, block.id)}] Checked done (${done.length}/${block.items.length}): ${done.map((i) => i.title).join("; ")}`,
        );
      }
    }
  });

  return lines.join("\n");
}

export function summarizeDocumentForAgent(doc: ScratchpadDocument): string {
  const unresolved = doc.annotations.filter((a) => !a.resolved);
  const resolved = doc.annotations.filter((a) => a.resolved);
  const blocksById = buildAllBlocksMap(doc.blocks);

  const out: string[] = [];
  out.push(
    `# Scratchpad: ${doc.title} (rev ${doc.revision}, ${doc.blocks.length} block(s))`,
  );
  if (doc.subtitle) out.push(doc.subtitle);

  if (doc.pages && doc.pages.length > 0) {
    out.push("");
    out.push(`## Pages (${doc.pages.length})`);
    for (const p of doc.pages) {
      const { openChoices, openAnnotations } = getPageOpenActionCounts(doc, p);
      const collapsedCount = p.blockIds.filter(
        (id) => blocksById.get(id)?.collapsed,
      ).length;
      const meta: string[] = [];
      if (collapsedCount > 0) meta.push(`${collapsedCount} collapsed`);
      if (openChoices > 0) {
        meta.push(`${openChoices} open choice${openChoices === 1 ? "" : "s"}`);
      }
      if (openAnnotations > 0) {
        meta.push(
          `${openAnnotations} open note${openAnnotations === 1 ? "" : "s"}`,
        );
      }
      const suffix = meta.length > 0 ? ` — ${meta.join(", ")}` : "";
      out.push(`- **${p.title}** (${p.id}): [${p.blockIds.join(", ")}]${suffix}`);
    }
  }

  const tasks = doc.tasks ?? [];
  if (tasks.length > 0) {
    const done = tasks.filter((t) => t.status === "done").length;
    out.push("");
    out.push(`## Canonical Tasks (${done}/${tasks.length} done)`);
    for (const t of tasks) {
      const meta = [
        t.priority ? `p:${t.priority}` : null,
        t.tag ? `#${t.tag}` : null,
        t.dueAt ? `due:${t.dueAt}` : null,
      ]
        .filter(Boolean)
        .join(" ");
      out.push(
        `- [${t.status}] (${t.id}) ${t.title}${meta ? ` [${meta}]` : ""}`,
      );
    }
  }

  out.push("");
  out.push("## Blocks");
  for (const block of doc.blocks) {
    const label = blockLabel(block, block.id);
    const collapsedTag = block.collapsed ? " [collapsed]" : "";
    if (block.type === "checklist") {
      const done = block.items.filter((i) => i.status === "done").length;
      out.push(`- **${label}**${collapsedTag}: ${done}/${block.items.length} done`);
      for (const item of block.items) {
        out.push(`  - [${item.status}] (${item.id}) ${item.title}`);
      }
    } else if (block.type === "decision") {
      const picked = block.selectedOptionId
        ? block.options.find((o) => o.id === block.selectedOptionId)?.name ??
          block.selectedOptionId
        : "none";
      const weights = block.criteria
        .map((c) => `${c.label}=${c.weight}`)
        .join(", ");
      out.push(`- **${label}**${collapsedTag}: selected=${picked}; weights: ${weights}`);
    } else if (block.type === "choices") {
      const answeredCount = block.questions.filter(
        (q) => formatChoicePicks(q).length > 0,
      ).length;
      out.push(
        `- **${label}**${collapsedTag}: ${answeredCount}/${block.questions.length} answered`,
      );
      for (const q of block.questions) {
        const picks = formatChoicePicks(q);
        const statusStr =
          picks.length > 0 ? `picked: ${picks.join(", ")}` : "open";
        out.push(`  - [${statusStr}] (${q.id}) ${q.question}`);
      }
    } else if (block.type === "inputs") {
      const vals = block.fields
        .map((f) => {
          const v = block.values?.[f.id] ?? f.defaultValue;
          return v !== undefined ? `${f.label}=${String(v)}` : null;
        })
        .filter((s): s is string => s !== null);
      out.push(
        `- **${label}**${collapsedTag}: ${vals.length > 0 ? vals.join(", ") : "no values set"}`,
      );
    } else if (block.type === "board") {
      const colSummary = block.columns
        .map((c) => `${c.title} (${c.cards.length})`)
        .join(" | ");
      out.push(`- **${label}**${collapsedTag}: ${colSummary}`);
    } else if (block.type === "acceptance") {
      const passed = block.items.filter((i) => i.status === "passed").length;
      out.push(`- **${label}**${collapsedTag}: ${passed}/${block.items.length} passed`);
      for (const item of block.items) {
        out.push(`  - [${item.status}] (${item.id}) ${item.criterion}`);
      }
    } else if (block.type === "variants") {
      const picked = block.selectedId
        ? block.options.find((o) => o.id === block.selectedId)?.label ??
          block.selectedId
        : "none";
      out.push(`- **${label}**${collapsedTag}: selected=${picked}`);
    } else if (block.type === "slideshow") {
      out.push(
        `- **${label}**${collapsedTag}: ${block.slides.length} slide${block.slides.length === 1 ? "" : "s"}${block.aspect ? ` (${block.aspect})` : ""}`,
      );
      for (let idx = 0; idx < block.slides.length; idx++) {
        const slide = block.slides[idx];
        const childList = slide.blocks
          .map((c) => `${c.type}:${c.id}`)
          .join(", ");
        out.push(
          `  - Slide ${idx + 1} (${slide.id}) ${slide.title}${childList ? ` [${childList}]` : ""}`,
        );
      }
    } else if (block.type === "html") {
      const stateKeys = block.state ? Object.keys(block.state) : [];
      out.push(
        `- **${label}**${collapsedTag}: html${block.fullBleed ? " (fullBleed)" : ""}${
          stateKeys.length > 0 ? `; state=${JSON.stringify(block.state)}` : ""
        }`,
      );
    } else {
      out.push(`- **${label}**${collapsedTag}`);
    }
  }

  const pendingEdits = doc.pendingEdits ?? [];
  if (pendingEdits.length > 0) {
    out.push("");
    out.push(`## Manual user edits since last read (${pendingEdits.length})`);
    for (const edit of pendingEdits) {
      const diff =
        edit.before !== undefined && edit.after !== undefined
          ? formatTextDiffSnippet(edit.before, edit.after, 160)
          : "";
      out.push(`- [${edit.target}] ${edit.summary}${diff}`);
    }
  }

  out.push("");
  out.push(`## Unresolved annotations (${unresolved.length})`);
  if (unresolved.length === 0) {
    out.push("_None_");
  } else {
    for (const a of unresolved) {
      const target = blockLabel(blocksById.get(a.blockId), a.blockId);
      const anchor = formatAnchorLabel(a.anchor);
      const imgSuffix =
        a.images && a.images.length > 0
          ? ` [screenshots: ${a.images.join(", ")}]`
          : "";
      out.push(
        `- (${a.id}) [${target}${anchor ? ` — ${anchor}` : ""}] (${a.author}): ${a.body}${imgSuffix}`,
      );
      for (const rep of a.replies ?? []) {
        out.push(`  - (${rep.author} reply): ${rep.body}`);
      }
    }
  }

  if (resolved.length > 0) {
    out.push("");
    out.push(`## Resolved annotations (${resolved.length})`);
    for (const a of resolved.slice(-10)) {
      const target = blockLabel(blocksById.get(a.blockId), a.blockId);
      out.push(`- (${a.id}) [${target}]: ${a.body}`);
    }
  }

  return out.join("\n");
}

/**
 * Formats a concise notice of unread user edits and unresolved user annotations
 * for ambient hints and non-read tool responses. Returns null when nothing is pending.
 */
export function formatPendingUserUpdatesNotice(
  doc: ScratchpadDocument,
  options?: { maxEdits?: number; maxAnnotations?: number },
): string | null {
  const unresolvedUser = getPendingAnnotationsForAgent(doc);
  const pendingEdits = doc.pendingEdits ?? [];
  const hasUserEdits = doc.userMutatedSinceAgentRead || pendingEdits.length > 0;
  if (!hasUserEdits && unresolvedUser.length === 0) return null;

  const parts: string[] = [];
  if (pendingEdits.length > 0) {
    parts.push(
      `${pendingEdits.length} manual user edit${pendingEdits.length === 1 ? "" : "s"}`,
    );
  } else if (doc.userMutatedSinceAgentRead) {
    parts.push("user edits since your last read");
  }
  if (unresolvedUser.length > 0) {
    parts.push(
      `${unresolvedUser.length} unresolved user annotation${unresolvedUser.length === 1 ? "" : "s"}`,
    );
  }

  const actionHint =
    unresolvedUser.length > 0
      ? "Call scratchpad_read to inspect them, reply in-thread with scratchpad_reply, and resolve addressed notes."
      : "Call scratchpad_read to inspect them.";

  const lines: string[] = [
    `Scratchpad ${JSON.stringify(doc.title)} has ${parts.join(" and ")}. ${actionHint}`,
  ];

  const maxEdits = options?.maxEdits ?? 5;
  if (pendingEdits.length > 0) {
    const shown = pendingEdits.slice(0, maxEdits);
    for (const edit of shown) {
      const diff =
        edit.before !== undefined && edit.after !== undefined
          ? formatTextDiffSnippet(edit.before, edit.after, 120)
          : "";
      lines.push(`- [${edit.target}] ${edit.summary}${diff}`);
    }
    if (pendingEdits.length > shown.length) {
      lines.push(`- …and ${pendingEdits.length - shown.length} more edit(s)`);
    }
  }

  const maxAnnotations = options?.maxAnnotations ?? 3;
  if (unresolvedUser.length > 0) {
    const blocksById = new Map(doc.blocks.map((b) => [b.id, b]));
    const shown = unresolvedUser.slice(0, maxAnnotations);
    for (const a of shown) {
      const target = blockLabel(blocksById.get(a.blockId), a.blockId);
      const body = a.body.length > 140 ? `${a.body.slice(0, 140)}…` : a.body;
      lines.push(`- Note (${a.id}) [${target}]: ${body}`);
    }
    if (unresolvedUser.length > shown.length) {
      lines.push(
        `- …and ${unresolvedUser.length - shown.length} more unresolved note(s)`,
      );
    }
  }

  return lines.join("\n");
}
