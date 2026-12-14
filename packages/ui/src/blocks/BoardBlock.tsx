import { useState } from "react";
import { Button, Icon, Input } from "../primitives.tsx";
import { attachTiltedDragGhost } from "../dragGhost.ts";
import type { AnnotationAnchor, ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";

type BoardBlockData = Extract<ScratchpadBlock, { type: "board" }>;

const TAG_TONE: Record<string, string> = {
  default: "bg-muted text-muted-foreground",
  info: "bg-primary/12 text-primary",
  success: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  warning: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  danger: "bg-destructive/12 text-destructive",
};

interface BoardBlockProps {
  block: BoardBlockData;
  editMode?: boolean;
  onMoveCard: (
    cardId: string,
    targetColumnId: string,
    targetIndex?: number,
  ) => void;
  onUpdateBlock?: (next: BoardBlockData) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

function makeShortId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 6)
      : Math.random().toString(36).slice(2, 8);
  return `${prefix}_${rand}`;
}

export function BoardBlock({
  block,
  editMode = false,
  onMoveCard,
  onUpdateBlock,
  onAnnotate,
}: BoardBlockProps) {
  const annotationUi = useAnnotationUi();
  const [dragCardId, setDragCardId] = useState<string | null>(null);
  const [overColId, setOverColId] = useState<string | null>(null);
  const [dragColId, setDragColId] = useState<string | null>(null);
  const [overDragCol, setOverDragCol] = useState<{
    colId: string;
    side: "before" | "after";
  } | null>(null);
  const [addingColId, setAddingColId] = useState<string | null>(null);
  const [newCardTitle, setNewCardTitle] = useState("");
  const [editingCol, setEditingCol] = useState<{ id: string; title: string } | null>(
    null,
  );
  const [editingCard, setEditingCard] = useState<{
    colId: string;
    cardId: string;
    title: string;
    detail: string;
    tag: string;
  } | null>(null);

  const canEditInline = Boolean(editMode && onUpdateBlock && !block.source);

  function addCard(colId: string) {
    if (!onUpdateBlock) return;
    const trimmed = newCardTitle.trim();
    if (!trimmed) return;
    const nextCols = block.columns.map((c) =>
      c.id === colId
        ? {
            ...c,
            cards: [...c.cards, { id: makeShortId("card"), title: trimmed }],
          }
        : c,
    );
    onUpdateBlock({ ...block, columns: nextCols });
    setNewCardTitle("");
    setAddingColId(null);
  }

  function saveCardEdit() {
    if (!onUpdateBlock || !editingCard) return;
    const trimmed = editingCard.title.trim();
    if (!trimmed) {
      setEditingCard(null);
      return;
    }
    const nextCols = block.columns.map((c) =>
      c.id === editingCard.colId
        ? {
            ...c,
            cards: c.cards.map((card) => {
              if (card.id !== editingCard.cardId) return card;
              const next = { ...card, title: trimmed };
              const detail = editingCard.detail.trim();
              const tag = editingCard.tag.trim();
              if (detail) next.detail = detail;
              else delete next.detail;
              if (tag) next.tag = tag;
              else delete next.tag;
              return next;
            }),
          }
        : c,
    );
    onUpdateBlock({ ...block, columns: nextCols });
    setEditingCard(null);
  }

  function removeCard(colId: string, cardId: string) {
    if (!onUpdateBlock) return;
    const nextCols = block.columns.map((c) =>
      c.id === colId
        ? { ...c, cards: c.cards.filter((card) => card.id !== cardId) }
        : c,
    );
    onUpdateBlock({ ...block, columns: nextCols });
  }

  function addColumn() {
    if (!onUpdateBlock || block.columns.length >= 8) return;
    const n = block.columns.length + 1;
    onUpdateBlock({
      ...block,
      columns: [
        ...block.columns,
        { id: makeShortId("col"), title: `Column ${n}`, cards: [] },
      ],
    });
  }

  function removeColumn(colId: string) {
    if (!onUpdateBlock || block.columns.length <= 1) return;
    onUpdateBlock({
      ...block,
      columns: block.columns.filter((c) => c.id !== colId),
    });
  }

  return (
    <div
      data-no-sidebar-swipe
      data-no-secondary-panel-swipe
      className="flex gap-3 overflow-x-auto pb-1"
    >
      {block.columns.map((col, colIdx) => {
        const isOver = overColId === col.id && dragCardId !== null;
        const colDropSide =
          overDragCol?.colId === col.id &&
          dragColId !== null &&
          dragColId !== col.id
            ? overDragCol.side
            : null;
        const prevCol = colIdx > 0 ? block.columns[colIdx - 1] : null;
        const nextCol =
          colIdx < block.columns.length - 1 ? block.columns[colIdx + 1] : null;
        return (
          <div
            key={col.id}
            data-board-col={col.id}
            onDragOver={(e) => {
              if (dragColId && dragColId !== col.id) {
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                const side: "before" | "after" =
                  e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                setOverDragCol((cur) =>
                  cur?.colId === col.id && cur.side === side
                    ? cur
                    : { colId: col.id, side },
                );
                return;
              }
              if (!dragCardId) return;
              e.preventDefault();
              e.stopPropagation();
              setOverColId(col.id);
            }}
            onDragLeave={() => {
              if (overColId === col.id) setOverColId(null);
              setOverDragCol((cur) => (cur?.colId === col.id ? null : cur));
            }}
            onDrop={(e) => {
              if (dragColId && dragColId !== col.id && onUpdateBlock) {
                e.preventDefault();
                e.stopPropagation();
                const cols = [...block.columns];
                const from = cols.findIndex((c) => c.id === dragColId);
                if (from >= 0) {
                  const [moved] = cols.splice(from, 1);
                  const to = cols.findIndex((c) => c.id === col.id);
                  if (to >= 0) {
                    const insertAt =
                      overDragCol?.colId === col.id &&
                      overDragCol.side === "after"
                        ? to + 1
                        : to;
                    cols.splice(insertAt, 0, moved);
                    onUpdateBlock({ ...block, columns: cols });
                  }
                }
                setDragColId(null);
                setOverDragCol(null);
                return;
              }
              if (dragCardId) {
                e.preventDefault();
                e.stopPropagation();
                onMoveCard(dragCardId, col.id);
              }
              setDragCardId(null);
              setOverColId(null);
            }}
            className={`relative flex min-w-52 flex-1 flex-col rounded-lg border p-2.5 transition-all duration-150 ${
              isOver
                ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                : "border-border/70 bg-muted/30"
            } ${
              dragColId === col.id
                ? "rotate-[2.5deg] scale-[0.985] opacity-35 ring-1 ring-primary/30"
                : ""
            }`}
          >
            {colDropSide === "before" && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -left-2 inset-y-1 z-20 w-0.5 rounded-full bg-primary shadow-xs"
              />
            )}
            {colDropSide === "after" && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-2 inset-y-1 z-20 w-0.5 rounded-full bg-primary shadow-xs"
              />
            )}
            <div
              draggable={Boolean(canEditInline && block.columns.length > 1 && !editingCol)}
              onDragStart={(e) => {
                if (!canEditInline || block.columns.length <= 1 || editingCol) return;
                e.stopPropagation();
                setDragColId(col.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", col.id);
                const colEl =
                  e.currentTarget.closest<HTMLElement>("[data-board-col]") ??
                  e.currentTarget;
                attachTiltedDragGhost(e, colEl);
              }}
              onDragEnd={(e) => {
                e.stopPropagation();
                setDragColId(null);
                setOverDragCol(null);
              }}
              className={`group/bcol mb-2 flex items-center justify-between gap-2 px-0.5 ${
                canEditInline && block.columns.length > 1
                  ? "cursor-grab active:cursor-grabbing"
                  : ""
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-1">
                {canEditInline && block.columns.length > 1 && (
                  <svg
                    viewBox="0 0 16 16"
                    fill="currentColor"
                    className="size-3 shrink-0 text-muted-foreground/50"
                    aria-hidden="true"
                  >
                    <circle cx="5.5" cy="4" r="1.2" />
                    <circle cx="10.5" cy="4" r="1.2" />
                    <circle cx="5.5" cy="8" r="1.2" />
                    <circle cx="10.5" cy="8" r="1.2" />
                    <circle cx="5.5" cy="12" r="1.2" />
                    <circle cx="10.5" cy="12" r="1.2" />
                  </svg>
                )}
              {canEditInline && editingCol?.id === col.id ? (
                <input
                  autoFocus
                  value={editingCol.title}
                  onChange={(e) =>
                    setEditingCol({ ...editingCol, title: e.target.value })
                  }
                  onBlur={() => {
                    const trimmed = editingCol.title.trim();
                    if (trimmed && trimmed !== col.title && onUpdateBlock) {
                      onUpdateBlock({
                        ...block,
                        columns: block.columns.map((c) =>
                          c.id === col.id ? { ...c, title: trimmed } : c,
                        ),
                      });
                    }
                    setEditingCol(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    else if (e.key === "Escape") setEditingCol(null);
                  }}
                  className="h-5 min-w-0 flex-1 rounded border border-primary/50 bg-background px-1 text-xs font-semibold text-foreground focus:outline-none"
                />
              ) : canEditInline ? (
                <button
                  type="button"
                  title="Click to rename column"
                  onClick={() => setEditingCol({ id: col.id, title: col.title })}
                  className="truncate rounded px-1 -mx-1 text-left text-xs font-semibold text-foreground hover:bg-muted"
                >
                  {col.title}
                </button>
              ) : (
                <span className="truncate text-xs font-semibold text-foreground">
                  {col.title}
                </span>
              )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                  {col.cards.length}
                </span>
                {canEditInline && block.columns.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove column ${col.title}`}
                    title={`Remove column ${col.title}`}
                    onClick={() => removeColumn(col.id)}
                    className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/bcol:opacity-100"
                  >
                    <Icon name="X" className="size-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-1 flex-col gap-2">
              {col.cards.map((card, idx) => {
                const cardAnchor: AnnotationAnchor = {
                  kind: "item",
                  itemId: card.id,
                  label: card.title,
                };
                const { hasNotes, isHighlighted } = getAnchorState(
                  annotationUi,
                  block.id,
                  cardAnchor,
                );
                return (
                <div
                  key={card.id}
                  data-scratchpad-anchor={anchorKey(cardAnchor)}
                  draggable
                  onDragStart={(e) => {
                    e.stopPropagation();
                    setDragCardId(card.id);
                  }}
                  onDragEnd={(e) => {
                    e.stopPropagation();
                    setDragCardId(null);
                    setOverColId(null);
                  }}
                  onDragOver={(e) => {
                    if (!dragCardId || dragCardId === card.id) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setOverColId(col.id);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (dragCardId && dragCardId !== card.id) {
                      onMoveCard(dragCardId, col.id, idx);
                    }
                    setDragCardId(null);
                    setOverColId(null);
                  }}
                  className={`group/card cursor-grab rounded-md border bg-card p-2.5 shadow-2xs transition hover:border-border active:cursor-grabbing ${
                    isHighlighted
                      ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                      : hasNotes
                        ? "border-primary/40"
                        : "border-border/70"
                  } ${
                    dragCardId === card.id ? "opacity-50" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    {canEditInline && editingCard?.cardId === card.id ? (
                      <div className="w-full space-y-1.5">
                        <Input
                          autoFocus
                          value={editingCard.title}
                          onChange={(e) =>
                            setEditingCard({
                              ...editingCard,
                              title: e.target.value,
                            })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              saveCardEdit();
                            } else if (e.key === "Escape") {
                              setEditingCard(null);
                            }
                          }}
                          placeholder="Card title"
                          className="h-6 text-xs"
                        />
                        <Input
                          value={editingCard.detail}
                          onChange={(e) =>
                            setEditingCard({
                              ...editingCard,
                              detail: e.target.value,
                            })
                          }
                          placeholder="Detail (optional)"
                          className="h-6 text-[11px]"
                        />
                        <div className="flex items-center gap-1">
                          <Input
                            value={editingCard.tag}
                            onChange={(e) =>
                              setEditingCard({
                                ...editingCard,
                                tag: e.target.value,
                              })
                            }
                            placeholder="Tag (optional)"
                            className="h-6 text-[11px]"
                          />
                          <Button
                            type="button"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={saveCardEdit}
                          >
                            Save
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {canEditInline ? (
                          <button
                            type="button"
                            title="Click to edit card"
                            onClick={() =>
                              setEditingCard({
                                colId: col.id,
                                cardId: card.id,
                                title: card.title,
                                detail: card.detail ?? "",
                                tag: card.tag ?? "",
                              })
                            }
                            className="text-left text-xs font-medium leading-snug text-foreground hover:underline"
                          >
                            {card.title}
                          </button>
                        ) : (
                          <div className="text-xs font-medium leading-snug text-foreground">
                            {card.title}
                          </div>
                        )}
                        <div className="flex shrink-0 items-center gap-0.5">
                          <AnchorNotePin blockId={block.id} anchor={cardAnchor} />
                          {canEditInline && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-5 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/card:opacity-100"
                              aria-label={`Remove ${card.title}`}
                              onClick={() => removeCard(col.id, card.id)}
                            >
                              <Icon name="Trash2" className="size-3" />
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-5 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/card:opacity-100"
                            aria-label={`Note on ${card.title}`}
                            onClick={() => onAnnotate(cardAnchor)}
                          >
                            <Icon name="MessageSquarePlus" className="size-3" />
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                  {card.detail && (
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      {card.detail}
                    </p>
                  )}
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <div>
                      {card.tag && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            TAG_TONE[card.tone ?? "default"]
                          }`}
                        >
                          {card.tag}
                        </span>
                      )}
                    </div>
                    {(prevCol || nextCol) && (
                      <div className="flex items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/card:opacity-100">
                        {prevCol && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-5 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                            aria-label={`Move ${card.title} to ${prevCol.title}`}
                            onClick={() => onMoveCard(card.id, prevCol.id)}
                          >
                            ‹
                          </Button>
                        )}
                        {nextCol && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-5 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                            aria-label={`Move ${card.title} to ${nextCol.title}`}
                            onClick={() => onMoveCard(card.id, nextCol.id)}
                          >
                            ›
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                );
              })}

              {col.cards.length === 0 && !canEditInline && (
                <div className="flex h-7 items-center justify-center rounded-md border border-dashed border-border/60 text-[11px] text-muted-foreground">
                  Drop card here
                </div>
              )}

              {canEditInline &&
                (addingColId === col.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      addCard(col.id);
                    }}
                    className="space-y-1.5 rounded-md border border-border bg-card p-2"
                  >
                    <Input
                      autoFocus
                      value={newCardTitle}
                      onChange={(e) => setNewCardTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setAddingColId(null);
                          setNewCardTitle("");
                        }
                      }}
                      placeholder="Card title…"
                      className="h-7 text-xs"
                    />
                    <div className="flex justify-end gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => {
                          setAddingColId(null);
                          setNewCardTitle("");
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        disabled={!newCardTitle.trim()}
                      >
                        Add
                      </Button>
                    </div>
                  </form>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 w-full justify-start gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setAddingColId(col.id);
                      setNewCardTitle("");
                    }}
                  >
                    <Icon name="Plus" className="size-3" />
                    <span>Add card</span>
                  </Button>
                ))}
            </div>
          </div>
        );
      })}
      {canEditInline && block.columns.length < 8 && (
        <button
          type="button"
          onClick={addColumn}
          className="flex min-w-36 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border/70 px-3 py-6 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-muted/30 hover:text-foreground"
        >
          <Icon name="Plus" className="size-3.5" />
          <span>Add column</span>
        </button>
      )}
    </div>
  );
}
