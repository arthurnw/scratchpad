import {
  findBlockById,
  type ScratchpadBlock,
  type ScratchpadPendingEdit,
  type ScratchpadTask,
  type UserEditedEntry,
} from "./schema.ts";

export type UserEditedMap = Record<string, UserEditedEntry>;

const MAX_USER_EDITED_KEYS = 500;
const MAX_BASE_VALUE_LEN = 2000;

/**
 * Single source of truth for `userEditedFields` keys across store writers,
 * `removeBlock` cleanup, and `setDoc` / `upsertBlock` merge readers.
 */
export const EditKeys = {
  layout: "layout",
  taskStatus: (taskId: string) => `tasks::${taskId}::status`,
  taskTitle: (taskId: string) => `tasks::${taskId}::title`,
  taskEdit: (taskId: string) => `tasks::${taskId}::edit`,
  taskAdded: (taskId: string) => `tasks::${taskId}::added`,
  taskRemoved: (taskId: string) => `tasks::${taskId}::removed`,
  isTaskKey: (key: string, taskId: string) =>
    key.startsWith(`tasks::${taskId}::`),

  blockAdded: (blockId: string) => `block::${blockId}::added`,
  checklistItemStatus: (blockId: string, itemId: string) =>
    `checklist::${blockId}::${itemId}::status`,
  checklistItemEdit: (blockId: string, itemId: string) =>
    `checklist::${blockId}::${itemId}::edit`,
  checklistItemAdded: (blockId: string, itemId: string) =>
    `checklist::${blockId}::${itemId}::added`,
  checklistItemRemoved: (blockId: string, itemId: string) =>
    `checklist::${blockId}::${itemId}::removed`,
  isChecklistItemKey: (key: string, blockId: string, itemId: string) =>
    key.startsWith(`checklist::${blockId}::${itemId}::`),

  decisionWeights: (blockId: string) => `decision::${blockId}::weights`,
  inputs: (blockId: string) => `inputs::${blockId}`,
  acceptanceItemStatus: (blockId: string, itemId: string) =>
    `acceptance::${blockId}::${itemId}::status`,
  html: (blockId: string) => `html::${blockId}`,
  markdown: (blockId: string) => `markdown::${blockId}`,
  table: (blockId: string) => `table::${blockId}`,
  board: (blockId: string) => `board::${blockId}`,

  isBlockKey: (key: string, blockId: string) => {
    const parts = key.split("::");
    return parts.length >= 2 && parts[0] !== "tasks" && parts[1] === blockId;
  },
} as const;

/**
 * Shared `pendingEdits[].target` builders so `store.ts` writers and
 * `userEdits.ts` unread-edit checks never drift.
 */
export const PendingTargets = {
  tasks: "tasks",
  layout: "Canvas layout",
  checklist: (blockId: string) => `checklist (${blockId})`,
  markdown: (blockId: string) => `markdown (${blockId})`,
  table: (blockId: string) => `table (${blockId})`,
  board: (blockId: string) => `board (${blockId})`,
} as const;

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

function finalizeMap(next: UserEditedMap): UserEditedMap | undefined {
  const keys = Object.keys(next);
  if (keys.length === 0) return undefined;
  if (keys.length > MAX_USER_EDITED_KEYS) {
    for (const k of keys.slice(0, keys.length - MAX_USER_EDITED_KEYS)) {
      delete next[k];
    }
  }
  return next;
}

/**
 * Records a user-edited scalar value (e.g. task status or title), preserving
 * the original pre-user-edit base across repeated clicks and dropping the key
 * if the user reverts back to that base.
 */
export function recordUserValueEdit(
  current: UserEditedMap | undefined,
  key: string,
  baseValue: string,
  nextValue?: string,
): UserEditedMap | undefined {
  const next: UserEditedMap = { ...(current ?? {}) };
  const prev = next[key];
  const effectiveBase =
    prev?.kind === "value" ? prev.base : baseValue.slice(0, MAX_BASE_VALUE_LEN);
  if (
    nextValue !== undefined &&
    effectiveBase === nextValue.slice(0, MAX_BASE_VALUE_LEN)
  ) {
    delete next[key];
  } else {
    next[key] = { kind: "value", base: effectiveBase };
  }
  return finalizeMap(next);
}

/**
 * Records a user edit on large structured/text content using a compact content
 * hash, preserving the original pre-user-edit hash across repeated edits.
 */
export function recordUserHashEdit(
  current: UserEditedMap | undefined,
  key: string,
  baseContent: string,
  nextContent: string,
): UserEditedMap | undefined {
  const next: UserEditedMap = { ...(current ?? {}) };
  const prev = next[key];
  const effectiveHash =
    prev?.kind === "hash" ? prev.baseHash : hashContent(baseContent);
  if (effectiveHash === hashContent(nextContent)) {
    delete next[key];
  } else {
    next[key] = { kind: "hash", baseHash: effectiveHash };
  }
  return finalizeMap(next);
}

/**
 * Records a structural/boolean user edit flag (e.g. item added, removed,
 * weights adjusted, widget state changed).
 */
export function recordUserFlagEdit(
  current: UserEditedMap | undefined,
  key: string,
): UserEditedMap | undefined {
  const next: UserEditedMap = { ...(current ?? {}), [key]: { kind: "flag" } };
  return finalizeMap(next);
}

export function clearUserEditKeys(
  current: UserEditedMap | undefined,
  matcher: (key: string) => boolean,
): UserEditedMap | undefined {
  if (!current) return undefined;
  const next: UserEditedMap = {};
  for (const [k, v] of Object.entries(current)) {
    if (!matcher(k)) next[k] = v;
  }
  return finalizeMap(next);
}

function hasUnreadEdit(
  pendingEdits: ScratchpadPendingEdit[],
  predicate: (e: ScratchpadPendingEdit) => boolean,
): boolean {
  return pendingEdits.some(predicate);
}

/**
 * Shared 3-way status preservation policy for tasks, inline checklists, and
 * acceptance items: keep the user's status if the incoming agent value matches
 * the stale pre-edit base or if the user already marked the item completed;
 * otherwise allow genuine forward progress and clear the key.
 */
function resolvePreservedStatus<T extends string>(
  tracked: UserEditedMap,
  key: string,
  incomingStatus: T,
  prevStatus: T,
  completedStatus: T,
): T {
  const entry = tracked[key];
  if (entry?.kind !== "value") return incomingStatus;
  if (incomingStatus === entry.base || prevStatus === completedStatus) {
    return prevStatus;
  }
  delete tracked[key];
  return incomingStatus;
}

/**
 * Shared hash + unread-edit preservation policy for markdown, table rows,
 * board columns, and canvas layout.
 */
function shouldPreserveHashedContent(
  tracked: UserEditedMap,
  key: string,
  incomingSerialized: string,
  pendingEdits: ScratchpadPendingEdit[],
  pendingTarget: string,
): boolean {
  const entry = tracked[key];
  if (entry?.kind !== "hash") return false;
  const unread = hasUnreadEdit(pendingEdits, (e) => e.target === pendingTarget);
  if (hashContent(incomingSerialized) === entry.baseHash || unread) {
    return true;
  }
  delete tracked[key];
  return false;
}

export function mergeTasksWithUserEdits(
  incomingTasks: ScratchpadTask[],
  existingTasks: ScratchpadTask[],
  userEdited: UserEditedMap | undefined,
  pendingEdits: ScratchpadPendingEdit[],
): {
  tasks: ScratchpadTask[];
  userEditedFields: UserEditedMap | undefined;
} {
  const tracked: UserEditedMap = { ...(userEdited ?? {}) };
  if (existingTasks.length === 0 && Object.keys(tracked).length === 0) {
    return { tasks: incomingTasks, userEditedFields: userEdited };
  }

  const existingById = new Map(existingTasks.map((t) => [t.id, t]));
  const merged: ScratchpadTask[] = [];
  const seenIds = new Set<string>();

  for (const inc of incomingTasks) {
    if (tracked[EditKeys.taskRemoved(inc.id)] !== undefined) {
      continue;
    }
    seenIds.add(inc.id);
    const prev = existingById.get(inc.id);
    if (!prev) {
      merged.push(inc);
      continue;
    }

    const next: ScratchpadTask = { ...inc };

    next.status = resolvePreservedStatus(
      tracked,
      EditKeys.taskStatus(inc.id),
      inc.status,
      prev.status,
      "done",
    );

    const titleKey = EditKeys.taskTitle(inc.id);
    const titleEntry = tracked[titleKey];
    if (titleEntry?.kind === "value") {
      const unreadTitle = hasUnreadEdit(
        pendingEdits,
        (e) => e.coalesceKey === titleKey,
      );
      if (inc.title === titleEntry.base || unreadTitle) {
        next.title = prev.title;
      } else {
        delete tracked[titleKey];
      }
    }

    if (tracked[EditKeys.taskEdit(inc.id)] !== undefined) {
      const unreadEdit = hasUnreadEdit(
        pendingEdits,
        (e) =>
          e.target === PendingTargets.tasks &&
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

  for (const prev of existingTasks) {
    if (
      tracked[EditKeys.taskAdded(prev.id)] !== undefined &&
      !seenIds.has(prev.id)
    ) {
      merged.push(prev);
      seenIds.add(prev.id);
    }
  }

  return {
    tasks: merged,
    userEditedFields: finalizeMap(tracked),
  };
}

export function mergeBlockWithUserEdits(
  incoming: ScratchpadBlock,
  existing: ScratchpadBlock | undefined,
  userEdited: UserEditedMap | undefined,
  pendingEdits: ScratchpadPendingEdit[],
): {
  block: ScratchpadBlock;
  userEditedFields: UserEditedMap | undefined;
} {
  if (!existing || existing.type !== incoming.type) {
    return { block: incoming, userEditedFields: userEdited };
  }

  const tracked: UserEditedMap = { ...(userEdited ?? {}) };
  const blockId = incoming.id;

  const finish = (block: ScratchpadBlock) => ({
    block,
    userEditedFields: finalizeMap(tracked),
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
        (e) => e.target === PendingTargets.checklist(blockId),
      );

      for (const incItem of incoming.items) {
        if (
          tracked[EditKeys.checklistItemRemoved(blockId, incItem.id)] !==
          undefined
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

        nextItem.status = resolvePreservedStatus(
          tracked,
          EditKeys.checklistItemStatus(blockId, incItem.id),
          incItem.status,
          prevItem.status,
          "done",
        );

        const editKey = EditKeys.checklistItemEdit(blockId, incItem.id);
        const editEntry = tracked[editKey];
        if (editEntry?.kind === "value") {
          if (incItem.title === editEntry.base || unreadBlockEdit) {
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
          tracked[EditKeys.checklistItemAdded(blockId, prevItem.id)] !==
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
      if (tracked[EditKeys.decisionWeights(blockId)] !== undefined) {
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

      if (tracked[EditKeys.inputs(blockId)] !== undefined) {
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
        const status = resolvePreservedStatus(
          tracked,
          EditKeys.acceptanceItemStatus(blockId, incItem.id),
          incItem.status,
          prevItem.status,
          "passed",
        );
        return status === incItem.status ? incItem : { ...incItem, status };
      });
      return finish({ ...incoming, items });
    }

    case "html": {
      if (existing.type !== "html" || !existing.state) {
        return finish(incoming);
      }
      if (tracked[EditKeys.html(blockId)] !== undefined) {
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
      if (
        shouldPreserveHashedContent(
          tracked,
          EditKeys.markdown(blockId),
          incoming.content,
          pendingEdits,
          PendingTargets.markdown(blockId),
        )
      ) {
        return finish({ ...incoming, content: existing.content });
      }
      return finish(incoming);
    }

    case "table": {
      if (existing.type !== "table") return finish(incoming);
      if (
        shouldPreserveHashedContent(
          tracked,
          EditKeys.table(blockId),
          JSON.stringify(incoming.rows),
          pendingEdits,
          PendingTargets.table(blockId),
        )
      ) {
        return finish({ ...incoming, rows: existing.rows });
      }
      return finish(incoming);
    }

    case "board": {
      if (existing.type !== "board" || incoming.source === "tasks") {
        return finish(incoming);
      }
      if (
        shouldPreserveHashedContent(
          tracked,
          EditKeys.board(blockId),
          JSON.stringify(incoming.columns),
          pendingEdits,
          PendingTargets.board(blockId),
        )
      ) {
        return finish({ ...incoming, columns: existing.columns });
      }
      return finish(incoming);
    }

    case "slideshow": {
      if (existing.type !== "slideshow") return finish(incoming);
      let nextTracked = finalizeMap(tracked);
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
  userEdited: UserEditedMap | undefined,
  pendingEdits: ScratchpadPendingEdit[],
): {
  blocks: ScratchpadBlock[];
  userEditedFields: UserEditedMap | undefined;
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

  if (nextTracked) {
    for (const prev of existingBlocks) {
      if (
        nextTracked[EditKeys.blockAdded(prev.id)] !== undefined &&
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
  userEdited: UserEditedMap | undefined,
  pendingEdits: ScratchpadPendingEdit[],
): {
  layout: string | undefined;
  userEditedFields: UserEditedMap | undefined;
} {
  if (
    !userEdited ||
    userEdited[EditKeys.layout] === undefined ||
    existingLayout === undefined
  ) {
    return { layout: incomingLayout, userEditedFields: userEdited };
  }
  const tracked: UserEditedMap = { ...userEdited };
  if (
    shouldPreserveHashedContent(
      tracked,
      EditKeys.layout,
      incomingLayout ?? "",
      pendingEdits,
      PendingTargets.layout,
    )
  ) {
    return { layout: existingLayout, userEditedFields: finalizeMap(tracked) };
  }
  return { layout: incomingLayout, userEditedFields: finalizeMap(tracked) };
}
