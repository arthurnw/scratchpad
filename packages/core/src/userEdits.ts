import {
  findBlockById,
  type ScratchpadBlock,
  type ScratchpadPendingEdit,
  type ScratchpadTask,
} from "./schema.ts";

/**
 * Compact, browser-safe content fingerprint (dual 32-bit FNV-1a) used to detect
 * whether an incoming agent bulk rewrite is repeating stale pre-edit content.
 */
export function hashContent(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * Records a user-edited key mapped to its pre-user-edit base value.
 * Preserves the original base value across repeated user clicks (e.g.
 * `todo` -> `in_progress` -> `done` keeps `"todo"` as the base) and drops the
 * key if the user reverts back to the original base value.
 */
export function recordUserEdit(
  current: Record<string, string> | undefined,
  key: string,
  baseValue: string,
  nextValue?: string,
): Record<string, string> | undefined {
  const next: Record<string, string> = { ...(current ?? {}) };
  const existingBase = next[key];
  const effectiveBase = existingBase !== undefined ? existingBase : baseValue;
  if (nextValue !== undefined && effectiveBase === nextValue) {
    delete next[key];
  } else {
    next[key] = effectiveBase;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

export function clearUserEditKeys(
  current: Record<string, string> | undefined,
  matcher: (key: string) => boolean,
): Record<string, string> | undefined {
  if (!current) return undefined;
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(current)) {
    if (!matcher(k)) next[k] = v;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function hasUnreadEdit(
  pendingEdits: ScratchpadPendingEdit[],
  predicate: (e: ScratchpadPendingEdit) => boolean,
): boolean {
  return pendingEdits.some(predicate);
}

export function mergeTasksWithUserEdits(
  incomingTasks: ScratchpadTask[],
  existingTasks: ScratchpadTask[],
  userEdited: Record<string, string> | undefined,
  pendingEdits: ScratchpadPendingEdit[],
): {
  tasks: ScratchpadTask[];
  userEditedFields: Record<string, string> | undefined;
} {
  const tracked: Record<string, string> = { ...(userEdited ?? {}) };
  if (existingTasks.length === 0 && Object.keys(tracked).length === 0) {
    return { tasks: incomingTasks, userEditedFields: userEdited };
  }

  const existingById = new Map(existingTasks.map((t) => [t.id, t]));
  const merged: ScratchpadTask[] = [];
  const seenIds = new Set<string>();

  for (const inc of incomingTasks) {
    // Do not resurrect a task the user manually deleted
    if (tracked[`tasks::${inc.id}::removed`] !== undefined) {
      continue;
    }
    seenIds.add(inc.id);
    const prev = existingById.get(inc.id);
    if (!prev) {
      merged.push(inc);
      continue;
    }

    const next: ScratchpadTask = { ...inc };

    // Preserve user-edited task status
    const statusKey = `tasks::${inc.id}::status`;
    const statusBase = tracked[statusKey];
    if (statusBase !== undefined) {
      if (inc.status === statusBase || prev.status === "done") {
        next.status = prev.status;
      } else {
        delete tracked[statusKey];
      }
    }

    // Preserve user-edited task title
    const titleKey = `tasks::${inc.id}::title`;
    const titleBase = tracked[titleKey];
    if (titleBase !== undefined) {
      const unreadTitle = hasUnreadEdit(
        pendingEdits,
        (e) => e.coalesceKey === titleKey,
      );
      if (inc.title === titleBase || unreadTitle) {
        next.title = prev.title;
      } else {
        delete tracked[titleKey];
      }
    }

    // Preserve user-edited non-status fields when unread
    const editKey = `tasks::${inc.id}::edit`;
    if (tracked[editKey] !== undefined) {
      const unreadEdit = hasUnreadEdit(
        pendingEdits,
        (e) =>
          e.target === "tasks" &&
          (e.coalesceKey === `tasks::${inc.id}` ||
            e.coalesceKey === titleKey),
      );
      if (unreadEdit) {
        next.title = prev.title;
        if (prev.detail !== undefined) next.detail = prev.detail;
        if (prev.tag !== undefined) next.tag = prev.tag;
        if (prev.priority !== undefined) next.priority = prev.priority;
        if (prev.column !== undefined) next.column = prev.column;
        if (prev.dueAt !== undefined) next.dueAt = prev.dueAt;
        if (prev.tone !== undefined) next.tone = prev.tone;
        if (prev.files !== undefined) next.files = prev.files;
      }
    }

    merged.push(next);
  }

  // Keep tasks manually added by the user if omitted from incoming payload
  for (const prev of existingTasks) {
    if (
      tracked[`tasks::${prev.id}::added`] !== undefined &&
      !seenIds.has(prev.id)
    ) {
      merged.push(prev);
      seenIds.add(prev.id);
    }
  }

  return {
    tasks: merged,
    userEditedFields: Object.keys(tracked).length > 0 ? tracked : undefined,
  };
}

export function mergeBlockWithUserEdits(
  incoming: ScratchpadBlock,
  existing: ScratchpadBlock | undefined,
  userEdited: Record<string, string> | undefined,
  pendingEdits: ScratchpadPendingEdit[],
): {
  block: ScratchpadBlock;
  userEditedFields: Record<string, string> | undefined;
} {
  if (!existing || existing.type !== incoming.type) {
    return { block: incoming, userEditedFields: userEdited };
  }

  const tracked: Record<string, string> = { ...(userEdited ?? {}) };
  const blockId = incoming.id;

  const finish = (block: ScratchpadBlock) => ({
    block,
    userEditedFields: Object.keys(tracked).length > 0 ? tracked : undefined,
  });

  switch (incoming.type) {
    case "checklist": {
      if (existing.type !== "checklist" || incoming.source === "tasks") {
        return finish(incoming);
      }
      const prevById = new Map(existing.items.map((i) => [i.id, i]));
      const items: typeof incoming.items = [];
      const seen = new Set<string>();
      const unreadBlockEdit = hasUnreadEdit(
        pendingEdits,
        (e) => e.target === `checklist (${blockId})`,
      );

      for (const incItem of incoming.items) {
        if (
          tracked[`checklist::${blockId}::${incItem.id}::removed`] !== undefined
        ) {
          continue;
        }
        seen.add(incItem.id);
        const prevItem = prevById.get(incItem.id);
        if (!prevItem) {
          items.push(incItem);
          continue;
        }
        const nextItem = { ...incItem };

        const statusKey = `checklist::${blockId}::${incItem.id}::status`;
        const statusBase = tracked[statusKey];
        if (statusBase !== undefined) {
          if (incItem.status === statusBase || prevItem.status === "done") {
            nextItem.status = prevItem.status;
          } else {
            delete tracked[statusKey];
          }
        }

        const editKey = `checklist::${blockId}::${incItem.id}::edit`;
        const editBase = tracked[editKey];
        if (editBase !== undefined) {
          if (incItem.title === editBase || unreadBlockEdit) {
            nextItem.title = prevItem.title;
            if (prevItem.detail !== undefined) nextItem.detail = prevItem.detail;
            if (prevItem.tag !== undefined) nextItem.tag = prevItem.tag;
          } else {
            delete tracked[editKey];
          }
        }

        items.push(nextItem);
      }

      for (const prevItem of existing.items) {
        if (
          tracked[`checklist::${blockId}::${prevItem.id}::added`] !==
            undefined &&
          !seen.has(prevItem.id)
        ) {
          items.push(prevItem);
          seen.add(prevItem.id);
        }
      }

      return finish({ ...incoming, items });
    }

    case "choices": {
      if (existing.type !== "choices") return finish(incoming);
      const prevById = new Map(existing.questions.map((q) => [q.id, q]));
      const questions = incoming.questions.map((incQ) => {
        const prevQ = prevById.get(incQ.id);
        if (!prevQ) return incQ;
        const validOptionIds = new Set(incQ.options.map((o) => o.id));
        const prevSelected = prevQ.selectedIds.filter((id) =>
          validOptionIds.has(id),
        );
        const nextQ = { ...incQ };
        if (prevSelected.length > 0 && incQ.selectedIds.length === 0) {
          nextQ.selectedIds = prevSelected;
        }
        if (prevQ.otherText && !incQ.otherText) {
          nextQ.otherText = prevQ.otherText;
        }
        return nextQ;
      });
      return finish({ ...incoming, questions });
    }

    case "decision": {
      if (existing.type !== "decision") return finish(incoming);
      const next = { ...incoming };
      if (
        existing.selectedOptionId != null &&
        incoming.selectedOptionId == null &&
        incoming.options.some((o) => o.id === existing.selectedOptionId)
      ) {
        next.selectedOptionId = existing.selectedOptionId;
      }
      if (tracked[`decision::${blockId}::weights`] !== undefined) {
        const prevWeights = new Map(
          existing.criteria.map((c) => [c.id, c.weight]),
        );
        next.criteria = incoming.criteria.map((c) => {
          const prevW = prevWeights.get(c.id);
          return prevW !== undefined ? { ...c, weight: prevW } : c;
        });
      }
      return finish(next);
    }

    case "variants": {
      if (existing.type !== "variants") return finish(incoming);
      if (
        existing.selectedId != null &&
        incoming.selectedId == null &&
        incoming.options.some((o) => o.id === existing.selectedId)
      ) {
        return finish({ ...incoming, selectedId: existing.selectedId });
      }
      return finish(incoming);
    }

    case "inputs": {
      if (existing.type !== "inputs" || !existing.values) {
        return finish(incoming);
      }
      const validFieldIds = new Set(incoming.fields.map((f) => f.id));
      const preserved: Record<string, string | number | boolean> = {};
      for (const [k, v] of Object.entries(existing.values)) {
        if (validFieldIds.has(k)) preserved[k] = v;
      }
      if (Object.keys(preserved).length === 0) return finish(incoming);

      if (tracked[`inputs::${blockId}`] !== undefined) {
        return finish({
          ...incoming,
          values: { ...(incoming.values ?? {}), ...preserved },
        });
      }
      if (!incoming.values || Object.keys(incoming.values).length === 0) {
        return finish({ ...incoming, values: preserved });
      }
      return finish(incoming);
    }

    case "acceptance": {
      if (existing.type !== "acceptance") return finish(incoming);
      const prevById = new Map(existing.items.map((i) => [i.id, i]));
      const items = incoming.items.map((incItem) => {
        const prevItem = prevById.get(incItem.id);
        if (!prevItem) return incItem;
        const statusKey = `acceptance::${blockId}::${incItem.id}::status`;
        const statusBase = tracked[statusKey];
        if (statusBase !== undefined) {
          if (incItem.status === statusBase || prevItem.status === "passed") {
            return { ...incItem, status: prevItem.status };
          }
          delete tracked[statusKey];
        }
        return incItem;
      });
      return finish({ ...incoming, items });
    }

    case "html": {
      if (existing.type !== "html" || !existing.state) {
        return finish(incoming);
      }
      if (tracked[`html::${blockId}`] !== undefined) {
        return finish({
          ...incoming,
          state: { ...(incoming.state ?? {}), ...existing.state },
        });
      }
      if (incoming.state === undefined) {
        return finish({ ...incoming, state: existing.state });
      }
      return finish(incoming);
    }

    case "markdown": {
      if (existing.type !== "markdown") return finish(incoming);
      const key = `markdown::${blockId}`;
      const baseHash = tracked[key];
      if (baseHash !== undefined) {
        const unread = hasUnreadEdit(
          pendingEdits,
          (e) => e.target === `markdown (${blockId})`,
        );
        if (hashContent(incoming.content) === baseHash || unread) {
          return finish({ ...incoming, content: existing.content });
        }
        delete tracked[key];
      }
      return finish(incoming);
    }

    case "table": {
      if (existing.type !== "table") return finish(incoming);
      const key = `table::${blockId}`;
      const baseHash = tracked[key];
      if (baseHash !== undefined) {
        const unread = hasUnreadEdit(
          pendingEdits,
          (e) => e.target === `table (${blockId})`,
        );
        if (hashContent(JSON.stringify(incoming.rows)) === baseHash || unread) {
          return finish({ ...incoming, rows: existing.rows });
        }
        delete tracked[key];
      }
      return finish(incoming);
    }

    case "board": {
      if (existing.type !== "board" || incoming.source === "tasks") {
        return finish(incoming);
      }
      const key = `board::${blockId}`;
      const baseHash = tracked[key];
      if (baseHash !== undefined) {
        const unread = hasUnreadEdit(
          pendingEdits,
          (e) => e.target === `board (${blockId})`,
        );
        if (
          hashContent(JSON.stringify(incoming.columns)) === baseHash ||
          unread
        ) {
          return finish({ ...incoming, columns: existing.columns });
        }
        delete tracked[key];
      }
      return finish(incoming);
    }

    case "slideshow": {
      if (existing.type !== "slideshow") return finish(incoming);
      let nextTracked: Record<string, string> | undefined =
        Object.keys(tracked).length > 0 ? tracked : undefined;
      const slides = incoming.slides.map((incSlide) => {
        const prevSlide = existing.slides.find((s) => s.id === incSlide.id);
        if (!prevSlide) return incSlide;
        const mergedBlocks = incSlide.blocks.map((incChild) => {
          const prevChild = prevSlide.blocks.find((b) => b.id === incChild.id);
          const res = mergeBlockWithUserEdits(
            incChild,
            prevChild,
            nextTracked,
            pendingEdits,
          );
          nextTracked = res.userEditedFields;
          return res.block as (typeof incSlide.blocks)[number];
        });
        return { ...incSlide, blocks: mergedBlocks };
      });
      return {
        block: { ...incoming, slides },
        userEditedFields: nextTracked,
      };
    }

    default:
      return finish(incoming);
  }
}

export function mergeBlocksWithUserEdits(
  incomingBlocks: ScratchpadBlock[],
  existingBlocks: ScratchpadBlock[],
  userEdited: Record<string, string> | undefined,
  pendingEdits: ScratchpadPendingEdit[],
): {
  blocks: ScratchpadBlock[];
  userEditedFields: Record<string, string> | undefined;
} {
  let nextTracked = userEdited;
  const merged: ScratchpadBlock[] = [];
  const seenIds = new Set<string>();

  for (const inc of incomingBlocks) {
    seenIds.add(inc.id);
    const prev = findBlockById(existingBlocks, inc.id);
    const res = mergeBlockWithUserEdits(inc, prev, nextTracked, pendingEdits);
    nextTracked = res.userEditedFields;
    merged.push(res.block);
  }

  // Keep blocks manually added by the user if omitted from incoming payload
  if (nextTracked) {
    for (const prev of existingBlocks) {
      if (
        nextTracked[`block::${prev.id}::added`] !== undefined &&
        !seenIds.has(prev.id)
      ) {
        merged.push(prev);
        seenIds.add(prev.id);
      }
    }
  }

  return { blocks: merged, userEditedFields: nextTracked };
}

export function mergeLayoutWithUserEdits(
  incomingLayout: string | undefined,
  existingLayout: string | undefined,
  userEdited: Record<string, string> | undefined,
  pendingEdits: ScratchpadPendingEdit[],
): {
  layout: string | undefined;
  userEditedFields: Record<string, string> | undefined;
} {
  if (!userEdited || userEdited.layout === undefined || existingLayout === undefined) {
    return { layout: incomingLayout, userEditedFields: userEdited };
  }
  const unread = hasUnreadEdit(
    pendingEdits,
    (e) => e.target === "Canvas layout",
  );
  if (
    incomingLayout !== undefined &&
    (hashContent(incomingLayout) === userEdited.layout || unread)
  ) {
    return { layout: existingLayout, userEditedFields: userEdited };
  }
  if (incomingLayout === undefined && unread) {
    return { layout: existingLayout, userEditedFields: userEdited };
  }
  const nextTracked = clearUserEditKeys(userEdited, (k) => k === "layout");
  return { layout: incomingLayout, userEditedFields: nextTracked };
}
