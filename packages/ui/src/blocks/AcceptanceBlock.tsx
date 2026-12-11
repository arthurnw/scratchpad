import { Button } from "../primitives.tsx";
import { Icon } from "../primitives.tsx";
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
  onUpdateStatus,
  onAnnotate,
}: {
  block: AcceptanceBlockData;
  onUpdateStatus: (itemId: string, status: AcceptanceStatus) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}) {
  const annotationUi = useAnnotationUi();
  const passedCount = block.items.filter((i) => i.status === "passed").length;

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
                <div className="text-sm text-foreground">{item.criterion}</div>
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
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <AnchorNotePin blockId={block.id} anchor={itemAnchor} />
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
      </div>
    </div>
  );
}
