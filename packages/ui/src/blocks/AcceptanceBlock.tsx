import { useState } from "react";
import { Button, Icon, Input } from "../primitives.tsx";
import type {
  AcceptanceStatus,
  AnnotationAnchor,
  ScratchpadBlock,
} from "@arthurnw/scratchpad-core/schema";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";

type AcceptanceBlockData = Extract<ScratchpadBlock, { type: "acceptance" }>;

const STATUS_STYLE: Record<
  AcceptanceStatus,
  { label: string; cls: string; next: AcceptanceStatus }
> = {
  passed: {
    label: "Passed",
    cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
    next: "pending",
  },
  failed: {
    label: "Failed",
    cls: "bg-destructive/15 text-destructive border-destructive/30",
    next: "passed",
  },
  blocked: {
    label: "Blocked",
    cls: "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30",
    next: "passed",
  },
  claimed: {
    label: "Claimed",
    cls: "bg-primary/15 text-primary border-primary/30",
    next: "passed",
  },
  pending: {
    label: "Pending",
    cls: "bg-muted text-muted-foreground border-border",
    next: "passed",
  },
};

export function AcceptanceBlock({
  block,
  editMode = false,
  autoFocus = false,
  onUpdateStatus,
  onUpdateBlock,
  onAnnotate,
}: {
  block: AcceptanceBlockData;
  editMode?: boolean;
  autoFocus?: boolean;
  onUpdateStatus: (itemId: string, status: AcceptanceStatus) => void;
  onUpdateBlock?: (next: AcceptanceBlockData) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}) {
  const annotationUi = useAnnotationUi();
  const [newCriterion, setNewCriterion] = useState("");
  const [editing, setEditing] = useState<{
    id: string;
    criterion: string;
    evidence: string;
    file: string;
  } | null>(null);
  const passedCount = block.items.filter((i) => i.status === "passed").length;
  const canEdit = Boolean(editMode && onUpdateBlock);

  function addItem() {
    if (!onUpdateBlock) return;
    const trimmed = newCriterion.trim();
    if (!trimmed) return;
    const rand =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().slice(0, 6)
        : Math.random().toString(36).slice(2, 8);
    onUpdateBlock({
      ...block,
      items: [
        ...block.items,
        { id: `acc_${rand}`, criterion: trimmed, status: "pending" },
      ],
    });
    setNewCriterion("");
  }

  function saveEdit() {
    if (!onUpdateBlock || !editing) return;
    const trimmed = editing.criterion.trim();
    if (!trimmed) {
      setEditing(null);
      return;
    }
    onUpdateBlock({
      ...block,
      items: block.items.map((item) => {
        if (item.id !== editing.id) return item;
        const next = { ...item, criterion: trimmed };
        const ev = editing.evidence.trim();
        const file = editing.file.trim();
        if (ev) next.evidence = ev;
        else delete next.evidence;
        if (file) next.file = file;
        else delete next.file;
        return next;
      }),
    });
    setEditing(null);
  }

  function removeItem(itemId: string) {
    if (!onUpdateBlock) return;
    onUpdateBlock({
      ...block,
      items: block.items.filter((i) => i.id !== itemId),
    });
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border/70 bg-card shadow-2xs">
      <div className="flex items-center justify-between border-b border-border/50 bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground">
        <span>Verification criteria</span>
        <span className="font-mono tabular-nums">
          {passedCount}/{block.items.length} passed
        </span>
      </div>
      <div className="divide-y divide-border/50">
        {block.items.map((item) => {
          const st = STATUS_STYLE[item.status];
          const itemAnchor: AnnotationAnchor = {
            kind: "item",
            itemId: item.id,
            label: item.criterion.slice(0, 60),
          };
          const { hasNotes, isHighlighted } = getAnchorState(
            annotationUi,
            block.id,
            itemAnchor,
          );
          return (
            <div
              key={item.id}
              data-scratchpad-anchor={anchorKey(itemAnchor)}
              className={`group/acc flex items-start gap-2.5 px-3 py-2.5 transition-colors ${
                isHighlighted
                  ? "bg-primary/10 ring-1 ring-inset ring-primary/40"
                  : hasNotes
                    ? "bg-primary/[0.03]"
                    : ""
              }`}
            >
              <button
                type="button"
                title={`Status: ${st.label} — click to mark ${st.next}`}
                onClick={() => onUpdateStatus(item.id, st.next)}
                className={`mt-0.5 shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium transition hover:opacity-80 ${st.cls}`}
              >
                {st.label}
              </button>
              <div className="min-w-0 flex-1 space-y-0.5">
                {canEdit && editing?.id === item.id ? (
                  <div className="space-y-1.5">
                    <Input
                      autoFocus
                      value={editing.criterion}
                      onChange={(e) =>
                        setEditing({ ...editing, criterion: e.target.value })
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          saveEdit();
                        } else if (e.key === "Escape") {
                          setEditing(null);
                        }
                      }}
                      placeholder="Criterion"
                      className="h-7 text-xs"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Input
                        value={editing.evidence}
                        onChange={(e) =>
                          setEditing({ ...editing, evidence: e.target.value })
                        }
                        placeholder="Evidence (optional)"
                        className="h-6 min-w-32 flex-1 text-[11px]"
                      />
                      <Input
                        value={editing.file}
                        onChange={(e) =>
                          setEditing({ ...editing, file: e.target.value })
                        }
                        placeholder="File path (optional)"
                        className="h-6 min-w-28 flex-1 font-mono text-[11px]"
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
                    {canEdit ? (
                      <button
                        type="button"
                        title="Click to edit criterion"
                        onClick={() =>
                          setEditing({
                            id: item.id,
                            criterion: item.criterion,
                            evidence: item.evidence ?? "",
                            file: item.file ?? "",
                          })
                        }
                        className="text-left text-sm text-foreground hover:underline"
                      >
                        {item.criterion}
                      </button>
                    ) : (
                      <div className="text-sm text-foreground">
                        {item.criterion}
                      </div>
                    )}
                    {item.evidence && (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {item.evidence}
                      </p>
                    )}
                    {item.file && (
                      <code className="inline-block rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {item.file}
                      </code>
                    )}
                  </>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <AnchorNotePin blockId={block.id} anchor={itemAnchor} />
                {canEdit && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/acc:opacity-100"
                    aria-label={`Remove ${item.criterion}`}
                    onClick={() => removeItem(item.id)}
                  >
                    <Icon name="Trash2" className="size-3" />
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-6 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/acc:opacity-100"
                  aria-label={`Note on ${item.criterion}`}
                  onClick={() => onAnnotate(itemAnchor)}
                >
                  <Icon name="MessageSquarePlus" className="size-3" />
                </Button>
              </div>
            </div>
          );
        })}
        {block.items.length === 0 && !canEdit && (
          <div className="px-3 py-3 text-xs italic text-muted-foreground">
            No criteria yet.
          </div>
        )}
      </div>
      {canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addItem();
          }}
          className="flex items-center gap-1.5 border-t border-border/50 bg-muted/15 px-3 py-2"
        >
          <Input
            autoFocus={autoFocus}
            value={newCriterion}
            onChange={(e) => setNewCriterion(e.target.value)}
            placeholder="Add acceptance criterion…"
            className="h-7 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            className="h-7 shrink-0 px-2.5 text-xs"
            disabled={!newCriterion.trim()}
          >
            Add
          </Button>
        </form>
      )}
    </div>
  );
}
