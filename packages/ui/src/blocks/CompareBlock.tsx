import { useRef, useState, type PointerEvent } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button, Icon } from "../primitives.tsx";
import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";

type CompareBlockData = Extract<ScratchpadBlock, { type: "compare" }>;

export function CompareBlock({
  threadId,
  block,
  onAnnotateBlock,
}: {
  threadId: string;
  block: CompareBlockData;
  onAnnotateBlock?: () => void;
}) {
  const { transport } = useScratchpadAdapter();
  const [mode, setMode] = useState<"slider" | "side-by-side" | "blink">(
    block.mode ?? "slider",
  );
  const [split, setSplit] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [showAfterInBlink, setShowAfterInBlink] = useState(true);
  const stageRef = useRef<HTMLDivElement>(null);

  const beforeUrl = transport.resolveImageUrl(threadId, block.beforeSrc);
  const afterUrl = transport.resolveImageUrl(threadId, block.afterSrc);

  function updateSplitFromClientX(clientX: number) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplit(Math.max(0, Math.min(100, Math.round(pct * 10) / 10)));
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    updateSplitFromClientX(e.clientX);
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    updateSplitFromClientX(e.clientX);
  }

  function handlePointerUp(e: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
  }

  return (
    <div className="space-y-2 rounded-lg border border-border/70 bg-card p-3 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-md border border-border/60 bg-background p-0.5 text-[11px]">
          {(
            [
              { id: "slider", label: "Wipe" },
              { id: "side-by-side", label: "Side by side" },
              { id: "blink", label: "Blink" },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`rounded px-2 py-0.5 transition-colors ${
                mode === m.id
                  ? "bg-primary/15 font-medium text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {mode === "blink" && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => setShowAfterInBlink((v) => !v)}
            >
              Showing: {showAfterInBlink ? block.afterLabel : block.beforeLabel}
            </Button>
          )}
          {onAnnotateBlock && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={onAnnotateBlock}
            >
              <Icon name="MessageSquarePlus" className="size-3" />
              Note
            </Button>
          )}
        </div>
      </div>

      {mode === "side-by-side" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <figure className="space-y-1">
            <figcaption className="text-[11px] font-medium text-muted-foreground">
              {block.beforeLabel}
            </figcaption>
            <img
              src={beforeUrl}
              alt={block.beforeLabel}
              className="block max-h-72 w-full rounded-md border border-border/60 bg-muted/20 object-contain"
            />
          </figure>
          <figure className="space-y-1">
            <figcaption className="text-[11px] font-medium text-muted-foreground">
              {block.afterLabel}
            </figcaption>
            <img
              src={afterUrl}
              alt={block.afterLabel}
              className="block max-h-72 w-full rounded-md border border-border/60 bg-muted/20 object-contain"
            />
          </figure>
        </div>
      ) : mode === "blink" ? (
        <div
          onClick={() => setShowAfterInBlink((v) => !v)}
          className="relative cursor-pointer overflow-hidden rounded-md border border-border/60 bg-muted/20"
        >
          <img
            src={showAfterInBlink ? afterUrl : beforeUrl}
            alt={showAfterInBlink ? block.afterLabel : block.beforeLabel}
            className="block max-h-80 w-full object-contain"
          />
          <span className="absolute left-2 top-2 rounded bg-background/85 px-2 py-0.5 text-[10px] font-medium text-foreground shadow">
            {showAfterInBlink ? block.afterLabel : block.beforeLabel} (click to flip)
          </span>
        </div>
      ) : (
        <div
          ref={stageRef}
          data-no-sidebar-swipe
          data-no-secondary-panel-swipe
          role="slider"
          tabIndex={0}
          aria-label="Comparison wipe position"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(split)}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              setSplit((s) => Math.max(0, s - 5));
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              setSplit((s) => Math.min(100, s + 5));
            }
          }}
          className="relative cursor-ew-resize overflow-hidden rounded-md border border-border/60 bg-muted/20 select-none touch-none focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <img
            src={afterUrl}
            alt={block.afterLabel}
            draggable={false}
            className="pointer-events-none block max-h-80 w-full object-contain"
          />
          <div
            style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
            className="pointer-events-none absolute inset-0"
          >
            <img
              src={beforeUrl}
              alt={block.beforeLabel}
              draggable={false}
              className="block h-full w-full object-contain"
            />
          </div>
          {/* Vertical wipe divider + centered draggable handle */}
          <div
            style={{ left: `${split}%` }}
            className="pointer-events-none absolute inset-y-0 -translate-x-1/2 flex items-center"
          >
            <div className="h-full w-0.5 bg-primary shadow" />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex size-7 items-center justify-center rounded-full border border-border bg-card text-xs font-medium text-foreground shadow-md">
              <span aria-hidden="true" className="leading-none tracking-tighter">
                ‹›
              </span>
            </div>
          </div>
          <span className="pointer-events-none absolute left-2 top-2 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-foreground shadow">
            {block.beforeLabel}
          </span>
          <span className="pointer-events-none absolute right-2 top-2 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-foreground shadow">
            {block.afterLabel}
          </span>
        </div>
      )}

      {block.caption && (
        <p className="text-xs text-muted-foreground">{block.caption}</p>
      )}
    </div>
  );
}
