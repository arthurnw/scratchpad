import { useState } from "react";
import { Button } from "../primitives.tsx";
import { Icon } from "../primitives.tsx";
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
  onMoveCard: (
    cardId: string,
    targetColumnId: string,
    targetIndex?: number,
  ) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

export function BoardBlock({
  block,
  onMoveCard,
  onAnnotate,
}: BoardBlockProps) {
  const annotationUi = useAnnotationUi();
  const [dragCardId, setDragCardId] = useState<string | null>(null);
  const [overColId, setOverColId] = useState<string | null>(null);

  return (
    <div
      data-no-sidebar-swipe
      data-no-secondary-panel-swipe
      className="flex gap-3 overflow-x-auto pb-1"
    >
      {block.columns.map((col, colIdx) => {
        const isOver = overColId === col.id && dragCardId !== null;
        const prevCol = colIdx > 0 ? block.columns[colIdx - 1] : null;
        const nextCol =
          colIdx < block.columns.length - 1 ? block.columns[colIdx + 1] : null;
        return (
          <div
            key={col.id}
            onDragOver={(e) => {
              if (!dragCardId) return;
              e.preventDefault();
              setOverColId(col.id);
            }}
            onDragLeave={() => {
              if (overColId === col.id) setOverColId(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragCardId) {
                onMoveCard(dragCardId, col.id);
              }
              setDragCardId(null);
              setOverColId(null);
            }}
            className={`flex min-w-52 flex-1 flex-col rounded-lg border p-2.5 transition-colors ${
              isOver
                ? "border-primary bg-primary/5"
                : "border-border/70 bg-muted/30"
            }`}
          >
            <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
              <span className="truncate text-xs font-semibold text-foreground">
                {col.title}
              </span>
              <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                {col.cards.length}
              </span>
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
                  onDragStart={() => setDragCardId(card.id)}
                  onDragEnd={() => {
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
                    <div className="text-xs font-medium leading-snug text-foreground">
                      {card.title}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <AnchorNotePin blockId={block.id} anchor={cardAnchor} />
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

              {col.cards.length === 0 && (
                <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-border/60 py-6 text-[11px] text-muted-foreground">
                  Drop card here
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
