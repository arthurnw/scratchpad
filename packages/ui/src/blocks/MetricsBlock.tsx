import { Button } from "../primitives.tsx";
import { Icon } from "../primitives.tsx";
import type { AnnotationAnchor, ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";

type MetricsBlockData = Extract<ScratchpadBlock, { type: "metrics" }>;

const TONE_TEXT: Record<string, string> = {
  default: "text-foreground",
  info: "text-primary",
  success: "text-emerald-600 dark:text-emerald-400",
  warning: "text-amber-600 dark:text-amber-400",
  danger: "text-destructive",
};

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 72;
  const h = 20;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width={w} height={h} className="shrink-0 overflow-visible">
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-primary/80"
        points={pts}
      />
    </svg>
  );
}

export function MetricsBlock({
  block,
  onAnnotate,
}: {
  block: MetricsBlockData;
  onAnnotate?: (anchor: AnnotationAnchor) => void;
}) {
  const annotationUi = useAnnotationUi();
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {block.items.map((item, idx) => {
          const itemAnchor: AnnotationAnchor = {
            kind: "item",
            itemId: item.id ?? item.label,
            label: `${item.label}: ${item.value}${item.unit ? ` ${item.unit}` : ""}`,
          };
          const { hasNotes, isHighlighted } = getAnchorState(
            annotationUi,
            block.id,
            itemAnchor,
          );
          return (
          <div
            key={item.id ?? `${item.label}-${idx}`}
            data-scratchpad-anchor={anchorKey(itemAnchor)}
            className={`group/metric relative rounded-lg border bg-card px-3.5 py-3 shadow-2xs transition-colors hover:border-border ${
              isHighlighted
                ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                : hasNotes
                  ? "border-primary/40"
                  : "border-border/70"
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <div className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {item.label}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <AnchorNotePin blockId={block.id} anchor={itemAnchor} />
                {onAnnotate && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="sp-hover-action size-5 shrink-0 text-muted-foreground opacity-70 transition-opacity hover:text-foreground focus-visible:opacity-100 sm:opacity-0 sm:group-hover/metric:opacity-100"
                    aria-label={`Note on ${item.label}`}
                    onClick={() => onAnnotate(itemAnchor)}
                  >
                    <Icon name="MessageSquarePlus" className="size-3" />
                  </Button>
                )}
              </div>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <div
                className={`truncate text-2xl font-semibold tracking-tight tabular-nums ${
                  TONE_TEXT[item.tone ?? "default"]
                }`}
              >
                {item.value}
                {item.unit && (
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    {item.unit}
                  </span>
                )}
              </div>
              {item.sparkline && item.sparkline.length >= 2 && (
                <Sparkline values={item.sparkline} />
              )}
            </div>
            {item.delta && (
              <div className="mt-1 truncate text-[11px] text-muted-foreground">
                {item.delta}
              </div>
            )}
          </div>
          );
        })}
      </div>

      {block.progress && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{block.progress.label ?? "Progress"}</span>
            <span className="tabular-nums">
              {block.progress.value} / {block.progress.max}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{
                width: `${Math.max(
                  0,
                  Math.min(100, (block.progress.value / block.progress.max) * 100),
                )}%`,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
