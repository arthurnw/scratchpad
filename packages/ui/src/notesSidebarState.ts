export const NOTES_FILTERS_OPEN_STORAGE_KEY = "scratchpad:notes-filters-open";

export interface NotesFilterControlState {
  search: string;
  statusFilter: string;
  authorFilter: string;
  blockFilter: string;
  sortMode: string;
}

export function readNotesFiltersOpen(
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  try {
    const resolved =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!resolved) return false;
    return resolved.getItem(NOTES_FILTERS_OPEN_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeNotesFiltersOpen(
  open: boolean,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  try {
    const resolved =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!resolved) return;
    resolved.setItem(NOTES_FILTERS_OPEN_STORAGE_KEY, open ? "true" : "false");
  } catch {
    // Ignore storage errors (private mode, quota, SSR).
  }
}

export function hasNonDefaultNotesControls(
  state: NotesFilterControlState,
): boolean {
  return (
    Boolean(state.search.trim()) ||
    state.statusFilter !== "open" ||
    state.authorFilter !== "all" ||
    state.blockFilter !== "all" ||
    state.sortMode !== "document"
  );
}
