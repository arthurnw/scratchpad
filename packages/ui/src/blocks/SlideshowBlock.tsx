import { useEffect, useRef, useState, type ReactNode } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button, Icon } from "../primitives.tsx";
import type {
  AnnotationAnchor,
  ScratchpadAnnotation,
  ScratchpadBlock,
  SlideChildBlock,
  SlideshowSlide,
} from "@arthurnw/scratchpad-core/schema";

type SlideshowBlockData = Extract<ScratchpadBlock, { type: "slideshow" }>;

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

function countSlideOpenNotes(
  slide: SlideshowSlide,
  slideshowId: string,
  annotations: ScratchpadAnnotation[],
): number {
  if (annotations.length === 0) return 0;
  const childIds = new Set(slide.blocks.map((b) => b.id));
  let count = 0;
  for (const note of annotations) {
    if (note.resolved) continue;
    if (childIds.has(note.blockId)) {
      count += 1;
    } else if (
      note.blockId === slideshowId &&
      note.anchor?.kind === "item" &&
      note.anchor.itemId === slide.id
    ) {
      count += 1;
    }
  }
  return count;
}

function SlideBlocksGrid({
  blocks,
  renderChildBlock,
}: {
  blocks: SlideChildBlock[];
  renderChildBlock: (child: SlideChildBlock) => ReactNode;
}) {
  if (blocks.length === 0) return null;
  const hasHalf = blocks.some((b) => b.width === "half");
  if (!hasHalf) {
    return (
      <div className="space-y-3">
        {blocks.map((child) => (
          <div key={child.id} data-scratchpad-slide-block={child.id}>
            {renderChildBlock(child)}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {blocks.map((child) => (
        <div
          key={child.id}
          data-scratchpad-slide-block={child.id}
          className={child.width === "half" ? "min-w-0" : "min-w-0 md:col-span-2"}
        >
          {renderChildBlock(child)}
        </div>
      ))}
    </div>
  );
}

export function SlideshowBlock({
  block,
  renderChildBlock,
  annotations = [],
  jumpToSlideId,
  onAnnotate,
}: {
  block: SlideshowBlockData;
  renderChildBlock: (child: SlideChildBlock) => ReactNode;
  annotations?: ScratchpadAnnotation[];
  jumpToSlideId?: string | null;
  onAnnotate?: (anchor: AnnotationAnchor) => void;
}) {
  const { renderers } = useScratchpadAdapter();
  const Markdown = renderers.Markdown;
  const [slideIdx, setSlideIdx] = useState(0);
  const [viewMode, setViewMode] = useState<"slide" | "overview">("slide");
  const [fullscreen, setFullscreen] = useState(false);
  const [showNotesInPresent, setShowNotesInPresent] = useState(true);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const slides = block.slides;
  const total = slides.length;
  const clamped = Math.max(0, Math.min(total - 1, slideIdx));
  const activeSlide = slides[clamped];

  // Jump to slide when an external annotation click targets this slideshow or a child block
  useEffect(() => {
    if (!jumpToSlideId) return;
    const idx = slides.findIndex((s) => s.id === jumpToSlideId);
    if (idx >= 0) {
      setSlideIdx(idx);
      setViewMode("slide");
    }
  }, [jumpToSlideId, slides]);

  // Keyboard navigation in fullscreen present mode
  useEffect(() => {
    if (!fullscreen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (isEditableElement(e.target)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setFullscreen(false);
      } else if (
        e.key === "ArrowRight" ||
        e.key === "PageDown" ||
        (e.key === " " && !e.shiftKey)
      ) {
        e.preventDefault();
        setSlideIdx((cur) => Math.min(total - 1, cur + 1));
      } else if (
        e.key === "ArrowLeft" ||
        e.key === "PageUp" ||
        (e.key === " " && e.shiftKey)
      ) {
        e.preventDefault();
        setSlideIdx((cur) => Math.max(0, cur - 1));
      } else if (e.key === "Home") {
        e.preventDefault();
        setSlideIdx(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setSlideIdx(total - 1);
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [fullscreen, total]);

  if (!activeSlide) return null;

  function goToSlide(next: number) {
    setSlideIdx(Math.max(0, Math.min(total - 1, next)));
  }

  function handleInlineKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (fullscreen || viewMode !== "slide") return;
    if (isEditableElement(e.target)) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      goToSlide(clamped + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      goToSlide(clamped - 1);
    }
  }

  const progressPct = total > 0 ? ((clamped + 1) / total) * 100 : 0;

  return (
    <>
      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleInlineKeyDown}
        className="overflow-hidden rounded-lg border border-border/70 bg-card shadow-2xs outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        {/* Top bar: slide pills + mode toggles + prev/next */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/25 px-3 py-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {slides.map((s, idx) => {
              const noteCount = countSlideOpenNotes(s, block.id, annotations);
              const isCurrent = viewMode === "slide" && idx === clamped;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    goToSlide(idx);
                    if (viewMode === "overview") setViewMode("slide");
                  }}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition-colors ${
                    isCurrent
                      ? "bg-primary/15 font-medium text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <span className="truncate max-w-[180px]">
                    {idx + 1}. {s.title}
                  </span>
                  {noteCount > 0 && (
                    <span className="inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-amber-500/20 px-1 font-mono text-[9px] font-semibold text-amber-700 dark:text-amber-400">
                      {noteCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant={viewMode === "overview" ? "secondary" : "ghost"}
              size="sm"
              className="h-6 gap-1 px-2 text-[11px]"
              aria-label={
                viewMode === "overview"
                  ? "Back to single-slide view"
                  : "Show all slides in a scrollable overview"
              }
              onClick={() =>
                setViewMode((m) => (m === "slide" ? "overview" : "slide"))
              }
            >
              <Icon name="LayoutGrid" className="size-3" />
              {viewMode === "overview" ? "Slides" : "All"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-2 text-[11px]"
              aria-label="Present slideshow fullscreen"
              onClick={() => setFullscreen(true)}
            >
              <Icon name="Maximize2" className="size-3" />
              Present
            </Button>
            {viewMode === "slide" && (
              <>
                <span className="mx-0.5 h-3.5 w-px bg-border/70" />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.5 text-xs"
                  disabled={clamped === 0}
                  onClick={() => goToSlide(clamped - 1)}
                  aria-label="Previous slide"
                >
                  ‹
                </Button>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {clamped + 1}/{total}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.5 text-xs"
                  disabled={clamped === total - 1}
                  onClick={() => goToSlide(clamped + 1)}
                  aria-label="Next slide"
                >
                  ›
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Thin progress bar in single-slide view */}
        {viewMode === "slide" && (
          <div className="h-0.5 w-full bg-muted/40">
            <div
              className="h-full bg-primary/70 transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}

        {/* Body: either active slide or scrollable overview of all slides */}
        {viewMode === "slide" ? (
          <div
            data-scratchpad-slide={activeSlide.id}
            className={`px-4 py-4 ${
              block.aspect === "16:9"
                ? "flex min-h-[340px] flex-col justify-between aspect-video max-h-[680px] overflow-y-auto"
                : ""
            }`}
          >
            <div className="space-y-3.5">
              {/* Slide heading */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                      {clamped + 1} / {total}
                    </span>
                    <h4 className="text-sm font-semibold text-foreground">
                      {activeSlide.title}
                    </h4>
                  </div>
                  {activeSlide.subtitle && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {activeSlide.subtitle}
                    </p>
                  )}
                </div>
                {onAnnotate && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 shrink-0 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                    aria-label={`Add note on slide "${activeSlide.title}"`}
                    onClick={() =>
                      onAnnotate({
                        kind: "item",
                        itemId: activeSlide.id,
                        label: `Slide ${clamped + 1}: ${activeSlide.title}`,
                      })
                    }
                  >
                    <Icon name="MessageSquarePlus" className="size-3" />
                  </Button>
                )}
              </div>

              {/* Optional slide narrative / note */}
              {activeSlide.note && (
                <div className="rounded-md border border-border/50 bg-muted/20 px-3 py-2 text-xs">
                  <Markdown content={activeSlide.note} />
                </div>
              )}

              {/* Child blocks */}
              <SlideBlocksGrid
                blocks={activeSlide.blocks}
                renderChildBlock={renderChildBlock}
              />
            </div>

            {/* Footer dot indicator + prev/next for long slides */}
            {total > 1 && (
              <div className="mt-4 flex items-center justify-between border-t border-border/40 pt-2.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  disabled={clamped === 0}
                  onClick={() => goToSlide(clamped - 1)}
                >
                  ‹ Prev
                </Button>
                <div className="flex items-center gap-1.5">
                  {slides.map((s, idx) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => goToSlide(idx)}
                      title={`${idx + 1}. ${s.title}`}
                      aria-label={`Go to slide ${idx + 1}: ${s.title}`}
                      className={`h-1.5 rounded-full transition-all ${
                        idx === clamped
                          ? "w-4 bg-primary"
                          : "w-1.5 bg-muted-foreground/30 hover:bg-muted-foreground/60"
                      }`}
                    />
                  ))}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  disabled={clamped === total - 1}
                  onClick={() => goToSlide(clamped + 1)}
                >
                  Next ›
                </Button>
              </div>
            )}
          </div>
        ) : (
          /* Overview / Scroll-all-slides mode */
          <div className="divide-y divide-border/60">
            {slides.map((slide, idx) => {
              const noteCount = countSlideOpenNotes(
                slide,
                block.id,
                annotations,
              );
              return (
                <div
                  key={slide.id}
                  data-scratchpad-slide={slide.id}
                  className="space-y-3 px-4 py-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            goToSlide(idx);
                            setViewMode("slide");
                          }}
                          className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary hover:bg-primary/20"
                          title="Focus this slide"
                        >
                          Slide {idx + 1}
                        </button>
                        <h4 className="text-sm font-semibold text-foreground">
                          {slide.title}
                        </h4>
                        {noteCount > 0 && (
                          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500/20 px-1 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                            {noteCount}
                          </span>
                        )}
                      </div>
                      {slide.subtitle && (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {slide.subtitle}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {onAnnotate && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                          aria-label={`Add note on slide "${slide.title}"`}
                          onClick={() =>
                            onAnnotate({
                              kind: "item",
                              itemId: slide.id,
                              label: `Slide ${idx + 1}: ${slide.title}`,
                            })
                          }
                        >
                          <Icon name="MessageSquarePlus" className="size-3" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                        onClick={() => {
                          goToSlide(idx);
                          setFullscreen(true);
                        }}
                      >
                        Present
                      </Button>
                    </div>
                  </div>
                  {slide.note && (
                    <div className="rounded-md border border-border/50 bg-muted/20 px-3 py-2 text-xs">
                      <Markdown content={slide.note} />
                    </div>
                  )}
                  <SlideBlocksGrid
                    blocks={slide.blocks}
                    renderChildBlock={renderChildBlock}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Fullscreen Present Overlay */}
      {fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={block.title || "Slideshow presentation"}
          className="fixed inset-0 z-50 flex flex-col bg-background text-foreground"
        >
          {/* Progress bar */}
          <div className="h-1 w-full shrink-0 bg-muted/40">
            <div
              className="h-full bg-primary transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Top bar */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-card/70 px-5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              {block.title && (
                <span className="truncate text-xs font-medium text-muted-foreground">
                  {block.title}
                </span>
              )}
              {block.title && (
                <span className="text-muted-foreground/40">/</span>
              )}
              <span className="truncate text-sm font-semibold text-foreground">
                {activeSlide.title}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {activeSlide.note && (
                <Button
                  type="button"
                  variant={showNotesInPresent ? "secondary" : "ghost"}
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => setShowNotesInPresent((v) => !v)}
                >
                  <Icon name="FileText" className="size-3.5" />
                  Notes
                </Button>
              )}
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {clamped + 1} / {total}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 gap-1 px-2.5 text-xs"
                onClick={() => setFullscreen(false)}
              >
                <Icon name="X" className="size-3.5" />
                Exit
                <kbd className="ml-0.5 rounded border border-border/70 bg-background/60 px-1 font-mono text-[10px] text-muted-foreground">
                  Esc
                </kbd>
              </Button>
            </div>
          </div>

          {/* Main centered stage */}
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8 sm:px-12">
            <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
              <div className="border-b border-border/50 pb-3">
                <h2 className="scratchpad-doc-title text-2xl font-semibold text-foreground">
                  {activeSlide.title}
                </h2>
                {activeSlide.subtitle && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {activeSlide.subtitle}
                  </p>
                )}
              </div>

              {activeSlide.note && showNotesInPresent && (
                <div className="rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm">
                  <Markdown content={activeSlide.note} />
                </div>
              )}

              <SlideBlocksGrid
                blocks={activeSlide.blocks}
                renderChildBlock={renderChildBlock}
              />
            </div>
          </div>

          {/* Bottom navigation bar */}
          <div className="flex shrink-0 items-center justify-between gap-4 border-t border-border/60 bg-card/70 px-5 py-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1 px-3 text-xs"
              disabled={clamped === 0}
              onClick={() => goToSlide(clamped - 1)}
            >
              ‹ Previous
            </Button>

            <div className="flex max-w-[60%] items-center gap-1.5 overflow-x-auto py-1">
              {slides.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => goToSlide(idx)}
                  title={`${idx + 1}. ${s.title}`}
                  className={`shrink-0 rounded-full transition-all ${
                    idx === clamped
                      ? "h-2 w-6 bg-primary"
                      : "h-2 w-2 bg-muted-foreground/30 hover:bg-muted-foreground/60"
                  }`}
                />
              ))}
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1 px-3 text-xs"
              disabled={clamped === total - 1}
              onClick={() => goToSlide(clamped + 1)}
            >
              Next ›
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
