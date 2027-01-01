import { useEffect, useRef, useState } from "react";
import { Button } from "../primitives.tsx";
import { Icon } from "../primitives.tsx";
import { Input } from "../primitives.tsx";
import type {
  AnnotationAnchor,
  ChecklistStatus,
  ScratchpadBlock,
} from "@arthurnw/scratchpad-core/schema";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";

type ChecklistBlockData = Extract<ScratchpadBlock, { type: "checklist" }>;

import {
  CHECKLIST_STATUS_ORDER,
  nextChecklistStatus,
} from "../checklistStatus.ts";

const STATUS_META: Record<
  ChecklistStatus,
  { label: string; className: string }
> = {
  todo: {
    label: "To do",
    className: "text-muted-foreground",
  },
  in_progress: {
    label: "In progress",
    className: "text-primary",
  },
  done: {
    label: "Done",
    className: "text-emerald-600 dark:text-emerald-400",
  },
  blocked: {
    label: "Blocked",
    className: "text-destructive",
  },
};

function StatusIcon({ status }: { status: ChecklistStatus }) {
  if (status === "done") {
    return (
      <svg viewBox="0 0 20 20" fill="none" className="size-4" aria-hidden="true">
        <circle cx="10" cy="10" r="8" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.6" />
        <path d="M6.5 10.2 8.8 12.5 13.5 7.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === "in_progress") {
    return (
      <svg viewBox="0 0 20 20" fill="none" className="size-4" aria-hidden="true">
        <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" />
        <path d="M10 6v4l2.5 1.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === "blocked") {
    return (
      <svg viewBox="0 0 20 20" fill="none" className="size-4" aria-hidden="true">
        <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" />
        <path d="M10 6.5v4.2M10 13.4h.01" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" fill="none" className="size-4" aria-hidden="true">
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

interface ChecklistBlockProps {
  block: ChecklistBlockData;
  editMode?: boolean;
  autoFocus?: boolean;
  onToggleItem: (itemId: string, nextStatus: ChecklistStatus) => void;
  onEditChecklist?: (
    action:
      | { kind: "add"; title: string; detail?: string; tag?: string }
      | {
          kind: "edit";
          itemId: string;
          title: string;
          detail?: string;
          tag?: string;
        }
      | { kind: "remove"; itemId: string }
      | { kind: "reorder"; itemIds: string[] },
  ) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

export function ChecklistBlock({
  block,
  editMode = false,
  autoFocus = false,
  onToggleItem,
  onEditChecklist,
  onAnnotate,
}: ChecklistBlockProps) {
  const annotationUi = useAnnotationUi();
  const [newTitle, setNewTitle] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [editingDetail, setEditingDetail] = useState("");
  const [editingTag, setEditingTag] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [statusMenuId, setStatusMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!statusMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setStatusMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setStatusMenuId(null);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [statusMenuId]);

  const doneCount = block.items.filter((i) => i.status === "done").length;
  const total = block.items.length;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  return (
    <div className="space-y-2.5">
      {total > 0 && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="tabular-nums">
            {doneCount}/{total}
          </span>
        </div>
      )}

      <ul className="divide-y divide-border/40">
        {block.items.map((item) => {
          const meta = STATUS_META[item.status];
          const isDragOver = dragOverId === item.id && dragId !== item.id;
          const itemAnchor: AnnotationAnchor = {
            kind: "item",
            itemId: item.id,
            label: item.title,
          };
          const { hasNotes, isHighlighted } = getAnchorState(
            annotationUi,
            block.id,
            itemAnchor,
          );
          return (
            <li
              key={item.id}
              data-scratchpad-anchor={anchorKey(itemAnchor)}
              draggable={Boolean(editMode && onEditChecklist)}
              onDragStart={() => setDragId(item.id)}
              onDragOver={(e) => {
                if (!editMode || !dragId || dragId === item.id) return;
                e.preventDefault();
                setDragOverId(item.id);
              }}
              onDragLeave={() => {
                if (dragOverId === item.id) setDragOverId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (!editMode || !onEditChecklist || !dragId || dragId === item.id) {
                  setDragId(null);
                  setDragOverId(null);
                  return;
                }
                const ids = block.items.map((i) => i.id);
                const from = ids.indexOf(dragId);
                const to = ids.indexOf(item.id);
                if (from >= 0 && to >= 0) {
                  ids.splice(from, 1);
                  ids.splice(to, 0, dragId);
                  onEditChecklist({ kind: "reorder", itemIds: ids });
                }
                setDragId(null);
                setDragOverId(null);
              }}
              onDragEnd={() => {
                setDragId(null);
                setDragOverId(null);
              }}
              className={`group flex items-start gap-2 rounded-md px-1.5 -mx-1.5 py-2 first:pt-1 last:pb-1 transition-colors ${
                isDragOver
                  ? "border-t-2 border-t-primary bg-primary/5"
                  : isHighlighted
                    ? "bg-primary/10 ring-1 ring-primary/40"
                    : hasNotes
                      ? "bg-primary/[0.03]"
                      : ""
              }`}
            >
              {editMode && onEditChecklist && (
                <span
                  title="Drag to reorder"
                  className="mt-0.5 cursor-grab select-none text-xs text-muted-foreground/60 hover:text-foreground active:cursor-grabbing"
                >
                  ⋮⋮
                </span>
              )}
              <div
                className="relative mt-0.5 shrink-0"
                ref={statusMenuId === item.id ? menuRef : undefined}
              >
                <button
                  type="button"
                  className={`block transition-transform hover:scale-110 ${meta.className}`}
                  aria-label={`${meta.label} — click to mark ${STATUS_META[nextChecklistStatus(item.status)].label}`}
                  title={`${meta.label} — click to mark ${STATUS_META[nextChecklistStatus(item.status)].label} (right-click to choose)`}
                  onClick={() => {
                    setStatusMenuId(null);
                    onToggleItem(item.id, nextChecklistStatus(item.status));
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setStatusMenuId((cur) => (cur === item.id ? null : item.id));
                  }}
                >
                  <StatusIcon status={item.status} />
                </button>
                {statusMenuId === item.id && (
                  <div
                    role="menu"
                    aria-label={`Set status for ${item.title}`}
                    className="absolute left-0 top-full z-30 mt-1 min-w-36 rounded-lg border border-border bg-card p-1 text-card-foreground shadow-lg"
                  >
                    {CHECKLIST_STATUS_ORDER.map((statusOption) => {
                      const optionMeta = STATUS_META[statusOption];
                      const active = item.status === statusOption;
                      return (
                        <button
                          key={statusOption}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          onClick={() => {
                            setStatusMenuId(null);
                            if (statusOption !== item.status) {
                              onToggleItem(item.id, statusOption);
                            }
                          }}
                          className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-muted ${
                            active ? "bg-muted/70 font-medium text-foreground" : "text-foreground"
                          }`}
                        >
                          <span className={`shrink-0 ${optionMeta.className}`}>
                            <StatusIcon status={statusOption} />
                          </span>
                          <span className="flex-1">{optionMeta.label}</span>
                          {active && (
                            <span className="text-[10px] text-muted-foreground">✓</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-0.5">
                {editMode && editingId === item.id && onEditChecklist ? (
                  <div className="space-y-1.5 rounded-md border border-primary/40 bg-background p-2">
                    <Input
                      autoFocus
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      placeholder="Item title"
                      className="h-7 text-xs"
                    />
                    <div className="flex gap-1.5">
                      <Input
                        value={editingDetail}
                        onChange={(e) => setEditingDetail(e.target.value)}
                        placeholder="Optional detail…"
                        className="h-6 flex-1 text-[11px]"
                      />
                      <Input
                        value={editingTag}
                        onChange={(e) => setEditingTag(e.target.value)}
                        placeholder="Tag"
                        className="h-6 w-24 text-[11px]"
                      />
                    </div>
                    <div className="flex justify-end gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={!editingTitle.trim()}
                        onClick={() => {
                          onEditChecklist({
                            kind: "edit",
                            itemId: item.id,
                            title: editingTitle.trim(),
                            detail: editingDetail,
                            tag: editingTag,
                          });
                          setEditingId(null);
                        }}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        onClick={() => {
                          if (!editMode || !onEditChecklist) return;
                          setEditingId(item.id);
                          setEditingTitle(item.title);
                          setEditingDetail(item.detail ?? "");
                          setEditingTag(item.tag ?? "");
                        }}
                        className={`text-sm leading-snug ${
                          editMode && onEditChecklist
                            ? "cursor-text rounded-xs px-0.5 -mx-0.5 hover:bg-primary/10"
                            : ""
                        } ${
                          item.status === "done"
                            ? "text-muted-foreground line-through"
                            : "text-foreground"
                        }`}
                      >
                        {item.title}
                      </span>
                      {item.tag && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          {item.tag}
                        </span>
                      )}
                      {item.status === "in_progress" && (
                        <button
                          type="button"
                          onClick={() =>
                            setStatusMenuId((cur) => (cur === item.id ? null : item.id))
                          }
                          title="Click to change status"
                          className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary transition-colors hover:bg-primary/25"
                        >
                          In progress
                        </button>
                      )}
                      {item.status === "blocked" && (
                        <button
                          type="button"
                          onClick={() =>
                            setStatusMenuId((cur) => (cur === item.id ? null : item.id))
                          }
                          title="Click to change status"
                          className="rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium text-destructive transition-colors hover:bg-destructive/25"
                        >
                          Blocked
                        </button>
                      )}
                    </div>
                    {item.detail && (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {item.detail}
                      </p>
                    )}
                    {item.files && item.files.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {item.files.map((file) => (
                          <code
                            key={file}
                            className="rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                          >
                            {file}
                          </code>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <AnchorNotePin blockId={block.id} anchor={itemAnchor} />
                {editMode && onEditChecklist && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove ${item.title}`}
                    onClick={() =>
                      onEditChecklist({ kind: "remove", itemId: item.id })
                    }
                  >
                    <Icon name="Trash2" className="size-3" />
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="sp-hover-action size-6 shrink-0 text-muted-foreground opacity-70 transition-opacity hover:text-foreground focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                  aria-label="Note on this item"
                  onClick={() =>
                    onAnnotate({
                      kind: "item",
                      itemId: item.id,
                      label: item.title,
                    })
                  }
                >
                  <Icon name="MessageSquarePlus" className="size-3" />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      {total === 0 && !editMode && (
        <p className="py-1 text-xs italic text-muted-foreground">
          No items yet.
        </p>
      )}

      {editMode && onEditChecklist && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = newTitle.trim();
            if (!trimmed) return;
            onEditChecklist({ kind: "add", title: trimmed });
            setNewTitle("");
          }}
          className="flex items-center gap-1.5 pt-1"
        >
          <Input
            autoFocus={autoFocus}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Add checklist item…"
            className="h-7 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            className="h-7 shrink-0 px-2.5 text-xs"
            disabled={!newTitle.trim()}
          >
            Add
          </Button>
        </form>
      )}
    </div>
  );
}
