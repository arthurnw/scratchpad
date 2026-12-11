import type {
  ChecklistStatus,
  ScratchpadBlock,
  ScratchpadTask,
  TaskFilter,
} from "@arthurnw/scratchpad-core/schema";

export const DEFAULT_TASK_COLUMNS: Array<{ id: ChecklistStatus; title: string }> = [
  { id: "todo", title: "To Do" },
  { id: "in_progress", title: "In Progress" },
  { id: "blocked", title: "Blocked" },
  { id: "done", title: "Done" },
];

export const STATUS_IDS = new Set<string>([
  "todo",
  "in_progress",
  "blocked",
  "done",
]);

export function filterTasks(
  tasks: ScratchpadTask[],
  filter?: TaskFilter,
): ScratchpadTask[] {
  if (!filter) return tasks;
  return tasks.filter((t) => {
    if (
      filter.status &&
      filter.status.length > 0 &&
      !filter.status.includes(t.status)
    ) {
      return false;
    }
    if (filter.tag && t.tag !== filter.tag) return false;
    if (filter.priority && t.priority !== filter.priority) return false;
    return true;
  });
}

export function projectBlockWithTasks(
  block: ScratchpadBlock,
  tasks: ScratchpadTask[],
): ScratchpadBlock {
  if (block.type === "checklist" && block.source === "tasks") {
    const filtered = filterTasks(tasks, block.filter);
    return {
      ...block,
      items: filtered.map((t) => ({
        id: t.id,
        title: t.title,
        ...(t.detail ? { detail: t.detail } : {}),
        status: t.status,
        ...(t.files ? { files: t.files } : {}),
        ...(t.tag ? { tag: t.tag } : {}),
      })),
    };
  }
  if (block.type === "board" && block.source === "tasks") {
    const filtered = filterTasks(tasks, block.filter);
    const colDefs =
      block.columns.length > 0
        ? block.columns.map((c) => ({ id: c.id, title: c.title }))
        : DEFAULT_TASK_COLUMNS;
    const colIds = new Set(colDefs.map((c) => c.id));
    return {
      ...block,
      columns: colDefs.map((col) => ({
        id: col.id,
        title: col.title,
        cards: filtered
          .filter((t) => {
            const key = t.column && colIds.has(t.column) ? t.column : t.status;
            return key === col.id;
          })
          .map((t) => ({
            id: t.id,
            title: t.title,
            ...(t.detail ? { detail: t.detail } : {}),
            ...(t.tag ? { tag: t.tag } : {}),
            ...(t.tone ? { tone: t.tone } : {}),
          })),
      })),
    };
  }
  if (block.type === "timeline" && block.source === "tasks") {
    const filtered = filterTasks(tasks, block.filter);
    return {
      ...block,
      events: filtered.map((t) => ({
        id: t.id,
        at: t.dueAt ?? t.status.replace("_", " "),
        title: t.title,
        ...(t.detail ? { detail: t.detail } : {}),
        tone:
          t.tone ??
          (t.status === "done"
            ? "success"
            : t.status === "blocked"
              ? "danger"
              : t.status === "in_progress"
                ? "info"
                : "default"),
        ...(t.tag ? { tag: t.tag } : {}),
      })),
    };
  }
  return block;
}
