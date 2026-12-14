import { useState } from "react";
import { Button, Icon, Input } from "../primitives.tsx";
import type { AnnotationAnchor, ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";

type TimelineBlockData = Extract<ScratchpadBlock, { type: "timeline" }>;

const DOT_TONE: Record<string, string> = {
  default: "bg-muted-foreground/60",
  info: "bg-primary",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-destructive",
};

export function TimelineBlock({
  block,
  editMode = false,
  autoFocus = false,
  onUpdateBlock,
  onAnnotate,
}: {
  block: TimelineBlockData;
  editMode?: boolean;
  autoFocus?: boolean;
  onUpdateBlock?: (next: TimelineBlockData) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}) {
  const annotationUi = useAnnotationUi();
  const [newAt, setNewAt] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newDetail, setNewDetail] = useState("");
  const [editing, setEditing] = useState<{
    id: string;
    at: string;
    title: string;
    detail: string;
  } | null>(null);
  const canEdit = Boolean(editMode && onUpdateBlock && !block.source);

  function addEvent() {
    if (!onUpdateBlock) return;
    const title = newTitle.trim();
    if (!title) return;
    const at =
      newAt.trim() ||
      new Date().toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      });
    const detail = newDetail.trim();
    const rand =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().slice(0, 6)
        : Math.random().toString(36).slice(2, 8);
    const ev = {
      id: `ev_${rand}`,
      at,
      title,
      ...(detail ? { detail } : {}),
    };
    onUpdateBlock({
      ...block,
      events: [...block.events, ev],
    });
    setNewAt("");
    setNewTitle("");
    setNewDetail("");
  }

  function saveEdit() {
    if (!onUpdateBlock || !editing) return;
    const title = editing.title.trim();
    const at = editing.at.trim();
    if (!title || !at) {
      setEditing(null);
      return;
    }
    const detail = editing.detail.trim();
    onUpdateBlock({
      ...block,
      events: block.events.map((ev) => {
        if (ev.id !== editing.id) return ev;
        const next = { ...ev, at, title };
        if (detail) next.detail = detail;
        else delete next.detail;
        return next;
      }),
    });
    setEditing(null);
  }

  function removeEvent(evId: string) {
    if (!onUpdateBlock) return;
    onUpdateBlock({
      ...block,
      events: block.events.filter((e) => e.id !== evId),
    });
  }

  return (
    <div className="space-y-3">
      {block.events.length === 0 && !canEdit && (
        <p className="py-1 text-xs italic text-muted-foreground">
          No events yet.
        </p>
      )}
      {block.events.length > 0 && (
        <ol className="relative ml-2 border-l border-border/80 pl-5 space-y-4">
          {block.events.map((ev) => {
            const evAnchor: AnnotationAnchor = {
              kind: "item",
              itemId: ev.id,
              label: `${ev.at}: ${ev.title}`,
            };
            const { hasNotes, isHighlighted } = getAnchorState(
              annotationUi,
              block.id,
              evAnchor,
            );
            return (
              <li
                key={ev.id}
                data-scratchpad-anchor={anchorKey(evAnchor)}
                className={`group/ev relative rounded-md px-1.5 -mx-1.5 py-0.5 transition-colors ${
                  isHighlighted
                    ? "bg-primary/10 ring-1 ring-primary/40"
                    : hasNotes
                      ? "bg-primary/[0.03]"
                      : ""
                }`}
              >
                <span
                  className={`absolute -left-[25px] top-1.5 size-2.5 rounded-full ring-4 ring-background ${
                    DOT_TONE[ev.tone ?? "default"]
                  }`}
                />
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {canEdit && editing?.id === ev.id ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <Input
                            value={editing.at}
                            onChange={(e) =>
                              setEditing({ ...editing, at: e.target.value })
                            }
                            placeholder="When"
                            className="h-6 w-28 font-mono text-[11px]"
                          />
                          <Input
                            autoFocus
                            value={editing.title}
                            onChange={(e) =>
                              setEditing({ ...editing, title: e.target.value })
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                saveEdit();
                              } else if (e.key === "Escape") {
                                setEditing(null);
                              }
                            }}
                            placeholder="Event title"
                            className="h-6 flex-1 text-xs"
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Input
                            value={editing.detail}
                            onChange={(e) =>
                              setEditing({ ...editing, detail: e.target.value })
                            }
                            placeholder="Detail (optional)"
                            className="h-6 flex-1 text-[11px]"
                          />
                          <Button
                            type="button"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={saveEdit}
                          >
                            Save
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-medium text-muted-foreground">
                            {ev.at}
                          </span>
                          {ev.tag && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {ev.tag}
                            </span>
                          )}
                        </div>
                        {canEdit ? (
                          <button
                            type="button"
                            title="Click to edit event"
                            onClick={() =>
                              setEditing({
                                id: ev.id,
                                at: ev.at,
                                title: ev.title,
                                detail: ev.detail ?? "",
                              })
                            }
                            className="mt-0.5 text-left text-sm font-medium text-foreground hover:underline"
                          >
                            {ev.title}
                          </button>
                        ) : (
                          <div className="mt-0.5 text-sm font-medium text-foreground">
                            {ev.title}
                          </div>
                        )}
                        {ev.detail && (
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                            {ev.detail}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <AnchorNotePin blockId={block.id} anchor={evAnchor} />
                    {canEdit && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-6 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/ev:opacity-100"
                        aria-label={`Remove ${ev.title}`}
                        onClick={() => removeEvent(ev.id)}
                      >
                        <Icon name="Trash2" className="size-3" />
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-6 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/ev:opacity-100"
                      aria-label={`Note on ${ev.title}`}
                      onClick={() => onAnnotate(evAnchor)}
                    >
                      <Icon name="MessageSquarePlus" className="size-3" />
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addEvent();
          }}
          className="space-y-1.5 pt-1"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              value={newAt}
              onChange={(e) => setNewAt(e.target.value)}
              placeholder="When (e.g. Today)"
              className="h-7 w-32 font-mono text-xs"
            />
            <Input
              autoFocus={autoFocus}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Add milestone or event…"
              className="h-7 min-w-40 flex-1 text-xs"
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
          </div>
          <Input
            value={newDetail}
            onChange={(e) => setNewDetail(e.target.value)}
            placeholder="Optional detail…"
            className="h-7 text-xs"
          />
        </form>
      )}
    </div>
  );
}
