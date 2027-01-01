import { useId, useMemo, useState, type ClipboardEvent } from "react";
import { useScratchpadAdapter } from "./adapter.tsx";
import {
  hasNonDefaultNotesControls,
  readNotesFiltersOpen,
  writeNotesFiltersOpen,
} from "./notesSidebarState.ts";
import { Button, Icon } from "./primitives.tsx";
import { ZoomPanLightbox } from "./ZoomPanLightbox.tsx";
import { blockLabel, formatAnchorLabel } from "@arthurnw/scratchpad-core/format";
import {
  forEachBlock,
  type AnnotationAnchor,
  type ScratchpadAnnotation,
  type ScratchpadBlock,
} from "@arthurnw/scratchpad-core/schema";

type StatusFilter = "open" | "done" | "all";
type AuthorFilter = "all" | "user" | "agent";
type SortMode = "document" | "newest" | "oldest";

interface NotesSidebarProps {
  threadId: string;
  blocks: ScratchpadBlock[];
  annotations: ScratchpadAnnotation[];
  width: number;
  onResize: (nextWidth: number) => void;
  onResolve: (annotationId: string, resolved: boolean) => void;
  onDelete: (annotationId: string) => void;
  onReply: (
    annotationId: string,
    body: string,
    images?: string[],
  ) => Promise<void>;
  onEdit?: (
    annotationId: string,
    body: string,
    images?: string[],
  ) => Promise<void>;
  onEditReply?: (
    annotationId: string,
    replyId: string,
    body: string,
    images?: string[],
  ) => Promise<void>;
  onAddDocumentNote: (point?: { x: number; y: number }) => void;
  onJumpToBlock: (blockId: string, anchor?: AnnotationAnchor) => void;
  hoveredAnnotationIds?: string[];
  focusedAnnotationIds?: string[];
  onHoverAnnotations?: (ids: string[]) => void;
  onClose: () => void;
  /** Render full-width / full-height over the canvas (mobile & narrow containers). */
  fullScreen?: boolean;
}

function sameImages(a: string[] | undefined, b: string[]): boolean {
  const prev = a ?? [];
  return prev.length === b.length && prev.every((v, i) => v === b[i]);
}

function latestTimestamp(note: ScratchpadAnnotation): number {
  let max = Date.parse(note.createdAt) || 0;
  for (const rep of note.replies ?? []) {
    const t = Date.parse(rep.createdAt) || 0;
    if (t > max) max = t;
  }
  return max;
}

export function NotesSidebar({
  threadId,
  blocks,
  annotations,
  width,
  onResize,
  onResolve,
  onDelete,
  onReply,
  onEdit,
  onEditReply,
  onAddDocumentNote,
  onJumpToBlock,
  hoveredAnnotationIds,
  focusedAnnotationIds,
  onHoverAnnotations,
  onClose,
  fullScreen = false,
}: NotesSidebarProps) {
  const { transport, onToastError } = useScratchpadAdapter();
  const filtersPanelId = useId();

  const [filtersOpen, setFiltersOpen] = useState<boolean>(() =>
    readNotesFiltersOpen(),
  );
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [authorFilter, setAuthorFilter] = useState<AuthorFilter>("all");
  const [blockFilter, setBlockFilter] = useState<string>("all");
  const [sortMode, setSortMode] = useState<SortMode>("document");

  function setFiltersOpenPersisted(next: boolean | ((cur: boolean) => boolean)) {
    setFiltersOpen((cur) => {
      const resolved = typeof next === "function" ? next(cur) : next;
      if (resolved !== cur) {
        writeNotesFiltersOpen(resolved);
      }
      return resolved;
    });
  }

  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyImages, setReplyImages] = useState<string[]>([]);
  const [uploadingReply, setUploadingReply] = useState(false);
  const [submittingReply, setSubmittingReply] = useState(false);

  const [editingTarget, setEditingTarget] = useState<
    | { kind: "note"; noteId: string }
    | { kind: "reply"; noteId: string; replyId: string }
    | null
  >(null);
  const [editDraft, setEditDraft] = useState("");
  const [editImages, setEditImages] = useState<string[]>([]);
  const [uploadingEdit, setUploadingEdit] = useState(false);
  const [submittingEdit, setSubmittingEdit] = useState(false);

  const blocksById = useMemo(() => {
    const map = new Map<string, ScratchpadBlock>();
    forEachBlock(blocks, (b) => {
      map.set(b.id, b);
    });
    return map;
  }, [blocks]);
  const blockOrder = useMemo(() => {
    const map = new Map<string, number>();
    map.set("__canvas__", -1);
    let idx = 0;
    forEachBlock(blocks, (b) => {
      map.set(b.id, idx++);
    });
    return map;
  }, [blocks]);

  const distinctBlockIds = useMemo(() => {
    const set = new Set<string>();
    for (const a of annotations) set.add(a.blockId);
    return Array.from(set).sort(
      (a, b) => (blockOrder.get(a) ?? 9999) - (blockOrder.get(b) ?? 9999),
    );
  }, [annotations, blockOrder]);

  const openCount = annotations.filter((a) => !a.resolved).length;
  const doneCount = annotations.length - openCount;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = annotations.filter((a) => {
      if (statusFilter === "open" && a.resolved) return false;
      if (statusFilter === "done" && !a.resolved) return false;
      if (authorFilter !== "all" && a.author !== authorFilter) return false;
      if (blockFilter !== "all" && a.blockId !== blockFilter) return false;
      if (q) {
        const target = blockLabel(blocksById.get(a.blockId), a.blockId).toLowerCase();
        const anchor = (formatAnchorLabel(a.anchor) ?? "").toLowerCase();
        const replyMatch = (a.replies ?? []).some((r) =>
          r.body.toLowerCase().includes(q),
        );
        if (
          !a.body.toLowerCase().includes(q) &&
          !target.includes(q) &&
          !anchor.includes(q) &&
          !replyMatch
        ) {
          return false;
        }
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === "newest") {
        return latestTimestamp(b) - latestTimestamp(a);
      }
      if (sortMode === "oldest") {
        return (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);
      }
      // document order
      const oa = blockOrder.get(a.blockId) ?? 9999;
      const ob = blockOrder.get(b.blockId) ?? 9999;
      if (oa !== ob) return oa - ob;
      return (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);
    });
  }, [
    annotations,
    statusFilter,
    authorFilter,
    blockFilter,
    search,
    sortMode,
    blocksById,
    blockOrder,
  ]);

  async function handleReplyPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length === 0) return;

    e.preventDefault();
    if (replyImages.length >= 4) {
      onToastError("Maximum 4 screenshots per reply");
      return;
    }

    setUploadingReply(true);
    try {
      const remaining = 4 - replyImages.length;
      for (const file of imageFiles.slice(0, remaining)) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () =>
            reject(new Error("Failed to read clipboard image"));
          reader.readAsDataURL(file);
        });
        const uploaded = await transport.uploadNoteImage(threadId, dataUrl);
        setReplyImages((prev) => [...prev, uploaded.path]);
      }
    } catch (err) {
      onToastError("Could not attach screenshot", err);
    } finally {
      setUploadingReply(false);
    }
  }

  async function submitReply(annotationId: string) {
    const trimmed = replyDraft.trim();
    if (!trimmed && replyImages.length === 0) return;
    setSubmittingReply(true);
    try {
      await onReply(
        annotationId,
        trimmed || "(screenshot attached)",
        replyImages.length > 0 ? replyImages : undefined,
      );
      setReplyDraft("");
      setReplyImages([]);
      setReplyingId(null);
    } finally {
      setSubmittingReply(false);
    }
  }

  async function handleEditPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length === 0) return;

    e.preventDefault();
    if (editImages.length >= 4) {
      onToastError("Maximum 4 screenshots per note");
      return;
    }

    setUploadingEdit(true);
    try {
      const remaining = 4 - editImages.length;
      for (const file of imageFiles.slice(0, remaining)) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () =>
            reject(new Error("Failed to read clipboard image"));
          reader.readAsDataURL(file);
        });
        const uploaded = await transport.uploadNoteImage(threadId, dataUrl);
        setEditImages((prev) => [...prev, uploaded.path]);
      }
    } catch (err) {
      onToastError("Could not attach screenshot", err);
    } finally {
      setUploadingEdit(false);
    }
  }

  function startEditNote(note: ScratchpadAnnotation) {
    setEditingTarget({ kind: "note", noteId: note.id });
    setEditDraft(note.body);
    setEditImages(note.images ? [...note.images] : []);
  }

  function startEditReply(
    noteId: string,
    replyId: string,
    body: string,
    imgs?: string[],
  ) {
    setEditingTarget({ kind: "reply", noteId, replyId });
    setEditDraft(body);
    setEditImages(imgs ? [...imgs] : []);
  }

  function cancelEdit() {
    setEditingTarget(null);
    setEditDraft("");
    setEditImages([]);
  }

  async function saveEditNote(note: ScratchpadAnnotation) {
    if (!onEdit) return;
    const trimmed = editDraft.trim();
    if (!trimmed && editImages.length === 0) return;
    const nextBody = trimmed || "(screenshot attached)";
    if (nextBody === note.body && sameImages(note.images, editImages)) {
      cancelEdit();
      return;
    }
    setSubmittingEdit(true);
    try {
      await onEdit(note.id, nextBody, editImages);
      cancelEdit();
    } finally {
      setSubmittingEdit(false);
    }
  }

  async function saveEditReply(
    noteId: string,
    replyId: string,
    prevBody: string,
    prevImages?: string[],
  ) {
    if (!onEditReply) return;
    const trimmed = editDraft.trim();
    if (!trimmed && editImages.length === 0) return;
    const nextBody = trimmed || "(screenshot attached)";
    if (nextBody === prevBody && sameImages(prevImages, editImages)) {
      cancelEdit();
      return;
    }
    setSubmittingEdit(true);
    try {
      await onEditReply(noteId, replyId, nextBody, editImages);
      cancelEdit();
    } finally {
      setSubmittingEdit(false);
    }
  }

  const hasActiveFilters =
    Boolean(search.trim()) ||
    authorFilter !== "all" ||
    blockFilter !== "all" ||
    statusFilter !== "open";

  const hasNonDefaultControls = hasNonDefaultNotesControls({
    search,
    statusFilter,
    authorFilter,
    blockFilter,
    sortMode,
  });

  function startResize(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const onMove = (moveEv: MouseEvent) => {
      const delta = startX - moveEv.clientX;
      const clamped = Math.max(210, Math.min(520, startW + delta));
      onResize(clamped);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  return (
    <aside
      style={fullScreen ? undefined : { width }}
      className={
        fullScreen
          ? "absolute inset-0 z-30 flex h-full w-full flex-col bg-background text-foreground"
          : "relative flex h-full shrink-0 flex-col border-l border-border bg-card/70 text-card-foreground"
      }
    >
      {/* Drag-to-resize handle on the left edge (desktop side rail only) */}
      {!fullScreen && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize notes rail"
          onMouseDown={startResize}
          className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize transition-colors hover:bg-primary/30 active:bg-primary/50"
        />
      )}

      {/* Rail header */}
      <div
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 ${
          fullScreen ? "bg-card/80 py-2.5" : "py-2"
        }`}
      >
        {fullScreen ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to canvas"
            className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-1.5 -ml-1.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted/70 active:bg-muted"
          >
            <Icon name="ChevronLeft" fallback="ArrowLeft" className="size-4 text-muted-foreground" />
            <Icon name="MessageSquare" className="size-3.5 text-primary" />
            <span>Notes ({openCount})</span>
          </button>
        ) : (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Icon name="MessageSquare" className="size-3.5 text-primary" />
            <span>Notes ({openCount})</span>
          </div>
        )}
        <div className="flex items-center gap-1">
          {annotations.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-expanded={filtersOpen}
              aria-controls={filtersPanelId}
              aria-label={
                filtersOpen
                  ? "Hide note filters"
                  : hasNonDefaultControls
                    ? "Search and filter notes (active)"
                    : "Search and filter notes"
              }
              className={`relative ${fullScreen ? "size-8" : "size-6"} ${
                filtersOpen ? "bg-muted text-foreground" : ""
              }`}
              onClick={() => setFiltersOpenPersisted((cur) => !cur)}
            >
              <Icon
                name="SlidersHorizontal"
                fallback="Filter"
                className={fullScreen ? "size-4" : "size-3.5"}
              />
              {!filtersOpen && hasNonDefaultControls && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute size-1.5 rounded-full bg-primary ${
                    fullScreen ? "top-1 right-1" : "top-0.5 right-0.5"
                  }`}
                />
              )}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={fullScreen ? "size-8" : "size-6"}
            aria-label="Add document note"
            onClick={(e) => onAddDocumentNote({ x: e.clientX, y: e.clientY })}
          >
            <Icon name="MessageSquarePlus" className={fullScreen ? "size-4" : "size-3.5"} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={fullScreen ? "size-8" : "size-6"}
            aria-label="Close notes sidebar"
            onClick={onClose}
          >
            <Icon name="X" className={fullScreen ? "size-4" : "size-3"} />
          </Button>
        </div>
      </div>

      {/* Collapsible search, filter & sort controls */}
      {annotations.length > 0 && filtersOpen && (
        <div
          id={filtersPanelId}
          className={`shrink-0 border-b border-border/50 bg-muted/20 ${
            fullScreen ? "space-y-2 px-3 py-2.5" : "space-y-1.5 px-2.5 py-2"
          }`}
        >
          <div className="relative">
            <Icon
              name="Search"
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground ${
                fullScreen ? "left-2.5 size-3.5" : "left-2 size-3"
              }`}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notes…"
              className={`w-full rounded border border-input bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring ${
                fullScreen ? "h-8 pl-8 pr-7 text-xs" : "h-6 pl-6 pr-5 text-[11px]"
              }`}
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <Icon name="X" className={fullScreen ? "size-3.5" : "size-3"} />
              </button>
            )}
          </div>

          {/* Status segmented pills */}
          <div className="flex items-center justify-between gap-1">
            <div
              role="tablist"
              aria-label="Filter notes by status"
              className={`sp-seg ${
                fullScreen ? "text-xs" : "text-[10px]"
              }`}
            >
              {(
                [
                  { id: "open", label: `Open (${openCount})` },
                  { id: "done", label: `Done (${doneCount})` },
                  { id: "all", label: "All" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === tab.id}
                  onClick={() => setStatusFilter(tab.id)}
                  className={`sp-seg-item ${
                    fullScreen ? "px-2.5 py-1" : "px-1.5 py-0.5"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Author, Block, Sort selects in a clean aligned grid */}
          <div className={`grid grid-cols-2 gap-1.5 ${fullScreen ? "text-xs" : "text-[10px]"}`}>
            <select
              aria-label="Filter by author"
              value={authorFilter}
              onChange={(e) => setAuthorFilter(e.target.value as AuthorFilter)}
              className={`w-full rounded border border-input bg-background px-2 text-foreground focus:outline-none ${
                fullScreen ? "h-8 text-xs" : "h-6 px-1.5 text-[11px]"
              }`}
            >
              <option value="all">All authors</option>
              <option value="user">You</option>
              <option value="agent">Agent</option>
            </select>

            <select
              aria-label="Sort notes"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className={`w-full rounded border border-input bg-background px-2 text-foreground focus:outline-none ${
                fullScreen ? "h-8 text-xs" : "h-6 px-1.5 text-[11px]"
              }`}
            >
              <option value="document">Doc order</option>
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
            </select>

            {distinctBlockIds.length > 1 && (
              <select
                aria-label="Filter by block"
                value={blockFilter}
                onChange={(e) => setBlockFilter(e.target.value)}
                className={`col-span-2 w-full truncate rounded border border-input bg-background px-2 text-foreground focus:outline-none ${
                  fullScreen ? "h-8 text-xs" : "h-6 px-1.5 text-[11px]"
                }`}
              >
                <option value="all">All blocks</option>
                {distinctBlockIds.map((id) => (
                  <option key={id} value={id}>
                    {blockLabel(blocksById.get(id), id)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}

      {/* Notes list */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {visible.length === 0 ? (
          <div className="space-y-2 py-8 text-center text-xs text-muted-foreground">
            <div>
              {annotations.length === 0
                ? "No notes yet. Highlight any text or click Note on a block."
                : "No notes match the current filters."}
            </div>
            {hasActiveFilters ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("open");
                  setAuthorFilter("all");
                  setBlockFilter("all");
                }}
              >
                Reset filters
              </Button>
            ) : (
              annotations.length > 0 &&
              doneCount > 0 &&
              statusFilter === "open" && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => setStatusFilter("done")}
                >
                  Show Done ({doneCount})
                </Button>
              )
            )}
          </div>
        ) : (
          visible.map((note) => {
            const target = blockLabel(blocksById.get(note.blockId), note.blockId);
            const anchorLabel = formatAnchorLabel(note.anchor);
            const replies = note.replies ?? [];
            const isReplying = replyingId === note.id;
            const isEditingNote =
              editingTarget?.kind === "note" && editingTarget.noteId === note.id;

            const isActive =
              Boolean(hoveredAnnotationIds?.includes(note.id)) ||
              Boolean(focusedAnnotationIds?.includes(note.id));

            return (
              <div
                key={note.id}
                data-sidebar-note-id={note.id}
                onMouseEnter={() => onHoverAnnotations?.([note.id])}
                onMouseLeave={() => onHoverAnnotations?.([])}
                className={`group rounded-lg border text-xs transition-all ${
                  isActive
                    ? "border-primary/70 bg-background ring-2 ring-primary/30 shadow-xs"
                    : note.resolved
                      ? "border-border/50 bg-background/50 text-muted-foreground"
                      : "border-border bg-background shadow-2xs"
                }`}
              >
                <div className="p-2.5">
                  <div className="mb-1 flex items-start justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToBlock(note.blockId, note.anchor);
                        if (fullScreen) onClose();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-mono text-[10px] font-medium text-primary hover:underline">
                          {target}
                        </span>
                        {note.author === "agent" && (
                          <span className="rounded bg-primary/10 px-1 text-[9px] font-medium text-primary">
                            Agent
                          </span>
                        )}
                        {note.resolved && (
                          <span className="rounded bg-muted px-1 text-[9px] font-medium text-muted-foreground">
                            Done
                          </span>
                        )}
                      </div>
                      {anchorLabel && (
                        <div className="truncate font-mono text-[10px] text-muted-foreground">
                          {anchorLabel}
                        </div>
                      )}
                    </button>
                    <div
                      className={`flex shrink-0 items-center gap-0.5 transition-opacity group-hover:opacity-100 ${
                        fullScreen ? "opacity-100" : "opacity-60"
                      }`}
                    >
                      {onEdit && note.author === "user" && !isEditingNote && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className={fullScreen ? "size-7" : "size-5"}
                          aria-label="Edit note"
                          onClick={() => startEditNote(note)}
                        >
                          <Icon name="Pencil" className={fullScreen ? "size-3.5" : "size-3"} />
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={fullScreen ? "size-7" : "size-5"}
                        aria-label={note.resolved ? "Reopen note" : "Resolve note"}
                        onClick={() => onResolve(note.id, !note.resolved)}
                      >
                        <Icon
                          name={note.resolved ? "RotateCcw" : "Check"}
                          className={fullScreen ? "size-3.5" : "size-3"}
                        />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={`${fullScreen ? "size-7" : "size-5"} text-muted-foreground hover:text-destructive`}
                        aria-label="Delete note"
                        onClick={() => onDelete(note.id)}
                      >
                        <Icon name="Trash2" className={fullScreen ? "size-3.5" : "size-3"} />
                      </Button>
                    </div>
                  </div>

                  {isEditingNote ? (
                    <div className="space-y-1.5">
                      <textarea
                        autoFocus
                        rows={Math.max(
                          2,
                          Math.min(8, editDraft.split("\n").length),
                        )}
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onPaste={(e) => void handleEditPaste(e)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                            e.preventDefault();
                            void saveEditNote(note);
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            cancelEdit();
                          }
                        }}
                        placeholder="Edit note or ⌘V screenshot… (⌘Enter to save)"
                        className="w-full resize-y rounded border border-input bg-background px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                      {editImages.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {editImages.map((imgPath) => (
                            <div
                              key={imgPath}
                              className="relative overflow-hidden rounded border border-border"
                            >
                              <img
                                src={transport.resolveNoteImageUrl(imgPath)}
                                alt="Attached screenshot"
                                className="h-12 max-w-24 object-cover"
                              />
                              <button
                                type="button"
                                aria-label="Remove screenshot"
                                onClick={() =>
                                  setEditImages((prev) =>
                                    prev.filter((p) => p !== imgPath),
                                  )
                                }
                                className="absolute top-0.5 right-0.5 flex size-4 items-center justify-center rounded-full bg-background/90 text-[10px] text-foreground shadow"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[9px] text-muted-foreground">
                          {uploadingEdit ? "Uploading…" : "⌘Enter · Esc"}
                        </span>
                        <div className="flex gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-5 px-1.5 text-[10px]"
                            onClick={cancelEdit}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            className="h-5 px-2 text-[10px]"
                            disabled={
                              submittingEdit ||
                              uploadingEdit ||
                              (!editDraft.trim() && editImages.length === 0)
                            }
                            onClick={() => void saveEditNote(note)}
                          >
                            Save
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div
                        className={`whitespace-pre-wrap break-words leading-relaxed ${
                          note.resolved ? "text-muted-foreground" : "text-foreground"
                        }`}
                      >
                        {note.body}
                        {note.updatedAt && (
                          <span className="ml-1.5 text-[10px] text-muted-foreground">
                            (edited)
                          </span>
                        )}
                      </div>

                      {note.images && note.images.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {note.images.map((imgPath) => {
                            const url = transport.resolveNoteImageUrl(imgPath);
                            return (
                              <button
                                key={imgPath}
                                type="button"
                                onClick={() => setLightboxUrl(url)}
                                className="overflow-hidden rounded border border-border/70 bg-muted/40 transition hover:ring-1 hover:ring-primary"
                              >
                                <img
                                  src={url}
                                  alt="Note screenshot"
                                  className="h-12 max-w-24 object-cover"
                                />
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Threaded replies */}
                {replies.length > 0 && (
                  <div className="space-y-1.5 border-t border-border/50 bg-muted/25 px-2.5 py-2">
                    {replies.map((rep) => {
                      const isEditingReply =
                        editingTarget?.kind === "reply" &&
                        editingTarget.noteId === note.id &&
                        editingTarget.replyId === rep.id;
                      return (
                        <div
                          key={rep.id}
                          className={`group/reply border-l-2 pl-2 text-[11px] leading-relaxed ${
                            rep.author === "agent"
                              ? "border-primary/60 text-foreground"
                              : "border-border text-foreground"
                          }`}
                        >
                          <div className="mb-0.5 flex items-center justify-between gap-1 text-[10px] font-medium text-muted-foreground">
                            <div className="flex items-center gap-1">
                              <Icon
                                name={rep.author === "agent" ? "Bot" : "MessageSquare"}
                                className="size-2.5"
                              />
                              <span>{rep.author === "agent" ? "Agent" : "You"}</span>
                              {rep.updatedAt && (
                                <span className="font-normal text-[9px]">
                                  (edited)
                                </span>
                              )}
                            </div>
                            {onEditReply &&
                              rep.author === "user" &&
                              !isEditingReply && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className={`sp-hover-action transition-opacity focus-visible:opacity-100 ${
                                    fullScreen
                                      ? "size-6 opacity-75"
                                      : "size-4 opacity-70 sm:opacity-0 sm:group-hover/reply:opacity-100"
                                  }`}
                                  aria-label="Edit reply"
                                  onClick={() =>
                                    startEditReply(
                                      note.id,
                                      rep.id,
                                      rep.body,
                                      rep.images,
                                    )
                                  }
                                >
                                  <Icon name="Pencil" className="size-2.5" />
                                </Button>
                              )}
                          </div>
                          {isEditingReply ? (
                            <div className="space-y-1">
                              <textarea
                                autoFocus
                                rows={Math.max(
                                  2,
                                  Math.min(6, editDraft.split("\n").length),
                                )}
                                value={editDraft}
                                onChange={(e) => setEditDraft(e.target.value)}
                                onPaste={(e) => void handleEditPaste(e)}
                                onKeyDown={(e) => {
                                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                    e.preventDefault();
                                    void saveEditReply(
                                      note.id,
                                      rep.id,
                                      rep.body,
                                      rep.images,
                                    );
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    cancelEdit();
                                  }
                                }}
                                placeholder="Edit reply… (⌘Enter to save)"
                                className="w-full resize-y rounded border border-input bg-background px-2 py-1 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                              />
                              {editImages.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {editImages.map((imgPath) => (
                                    <div
                                      key={imgPath}
                                      className="relative overflow-hidden rounded border border-border"
                                    >
                                      <img
                                        src={transport.resolveNoteImageUrl(imgPath)}
                                        alt="Attached screenshot"
                                        className="h-10 max-w-20 object-cover"
                                      />
                                      <button
                                        type="button"
                                        aria-label="Remove screenshot"
                                        onClick={() =>
                                          setEditImages((prev) =>
                                            prev.filter((p) => p !== imgPath),
                                          )
                                        }
                                        className="absolute top-0.5 right-0.5 flex size-3.5 items-center justify-center rounded-full bg-background/90 text-[9px] text-foreground shadow"
                                      >
                                        ×
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[9px] text-muted-foreground">
                                  {uploadingEdit ? "Uploading…" : "⌘Enter · Esc"}
                                </span>
                                <div className="flex gap-1">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-5 px-1.5 text-[10px]"
                                    onClick={cancelEdit}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    className="h-5 px-2 text-[10px]"
                                    disabled={
                                      submittingEdit ||
                                      uploadingEdit ||
                                      (!editDraft.trim() && editImages.length === 0)
                                    }
                                    onClick={() =>
                                      void saveEditReply(
                                        note.id,
                                        rep.id,
                                        rep.body,
                                        rep.images,
                                      )
                                    }
                                  >
                                    Save
                                  </Button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="whitespace-pre-wrap break-words">
                                {rep.body}
                              </div>
                              {rep.images && rep.images.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {rep.images.map((imgPath) => {
                                    const url =
                                      transport.resolveNoteImageUrl(imgPath);
                                    return (
                                      <button
                                        key={imgPath}
                                        type="button"
                                        onClick={() => setLightboxUrl(url)}
                                        className="overflow-hidden rounded border border-border/70 bg-muted/40 transition hover:ring-1 hover:ring-primary"
                                      >
                                        <img
                                          src={url}
                                          alt="Reply screenshot"
                                          className="h-10 max-w-20 object-cover"
                                        />
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Inline reply composer */}
                <div className="border-t border-border/40 px-2 py-1">
                  {isReplying ? (
                    <div className="space-y-1.5">
                      <textarea
                        autoFocus
                        rows={2}
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        onPaste={(e) => void handleReplyPaste(e)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                            e.preventDefault();
                            void submitReply(note.id);
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            setReplyingId(null);
                            setReplyDraft("");
                            setReplyImages([]);
                          }
                        }}
                        placeholder={
                          note.resolved
                            ? "Reply or ⌘V screenshot to reopen… (⌘Enter)"
                            : "Reply or ⌘V screenshot… (⌘Enter)"
                        }
                        className="w-full resize-none rounded border border-input bg-background px-2 py-1 text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                      {replyImages.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {replyImages.map((imgPath) => (
                            <div
                              key={imgPath}
                              className="relative overflow-hidden rounded border border-border"
                            >
                              <img
                                src={transport.resolveNoteImageUrl(imgPath)}
                                alt="Attached screenshot"
                                className="h-10 max-w-20 object-cover"
                              />
                              <button
                                type="button"
                                aria-label="Remove screenshot"
                                onClick={() =>
                                  setReplyImages((prev) =>
                                    prev.filter((p) => p !== imgPath),
                                  )
                                }
                                className="absolute top-0.5 right-0.5 flex size-3.5 items-center justify-center rounded-full bg-background/90 text-[9px] text-foreground shadow"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[9px] text-muted-foreground">
                          {uploadingReply ? "Uploading…" : "⌘V screenshot"}
                        </span>
                        <div className="flex gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-5 px-1.5 text-[10px]"
                            onClick={() => {
                              setReplyingId(null);
                              setReplyDraft("");
                              setReplyImages([]);
                            }}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            className="h-5 px-2 text-[10px]"
                            disabled={
                              submittingReply ||
                              uploadingReply ||
                              (!replyDraft.trim() && replyImages.length === 0)
                            }
                            onClick={() => void submitReply(note.id)}
                          >
                            Reply
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setReplyingId(note.id);
                        setReplyDraft("");
                        setReplyImages([]);
                      }}
                      className={`block w-full rounded px-1.5 text-left text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground ${
                        fullScreen ? "py-1.5 text-xs" : "py-1 text-[11px]"
                      }`}
                    >
                      {note.resolved ? "Reply to reopen…" : "Reply…"}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <ZoomPanLightbox
        open={lightboxUrl !== null}
        onClose={() => setLightboxUrl(null)}
        title="Note screenshot"
      >
        {lightboxUrl && (
          <img
            src={lightboxUrl}
            alt="Note screenshot"
            draggable={false}
            className="block max-h-[82vh] max-w-[92vw] rounded-lg border border-border object-contain shadow-lg select-none"
          />
        )}
      </ZoomPanLightbox>
    </aside>
  );
}
