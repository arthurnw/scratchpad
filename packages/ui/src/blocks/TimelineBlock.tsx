import { Button } from "../primitives.tsx";
import { Icon } from "../primitives.tsx";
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
  onAnnotate,
}: {
  block: TimelineBlockData;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}) {
  const annotationUi = useAnnotationUi();
  return (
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
              <div className="mt-0.5 text-sm font-medium text-foreground">
                {ev.title}
              </div>
              {ev.detail && (
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {ev.detail}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <AnchorNotePin blockId={block.id} anchor={evAnchor} />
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
  );
}
