import type { ChecklistStatus } from "@arthurnw/scratchpad-core/schema";

export const CHECKLIST_STATUS_ORDER: readonly ChecklistStatus[] = [
  "todo",
  "in_progress",
  "done",
  "blocked",
];

export function nextChecklistStatus(status: ChecklistStatus): ChecklistStatus {
  const index = CHECKLIST_STATUS_ORDER.indexOf(status);
  return CHECKLIST_STATUS_ORDER[(index + 1) % CHECKLIST_STATUS_ORDER.length]!;
}
