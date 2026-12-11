import { useState, type MouseEvent } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button, Icon } from "../primitives.tsx";
import type {
  AnnotationAnchor,
  ScratchpadAnnotation,
  ScratchpadBlock,
} from "@arthurnw/scratchpad-core/schema";
import { anchorKey, useAnnotationUi } from "../AnchorNotePin.tsx";

type ImageBlockData = Extract<ScratchpadBlock, { type: "image" }>;

interface ImageBlockProps {
  threadId: string;
  block: ImageBlockData;
  annotations: ScratchpadAnnotation[];
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

export function ImageBlock({
  threadId,
  block,
  annotations,
  onAnnotate,
}: ImageBlockProps) {
  const { transport } = useScratchpadAdapter();
  const annotationUi = useAnnotationUi();
  const [pinMode, setPinMode] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const url = transport.resolveImageUrl(threadId, block.src);
  const pointNotes = annotations.filter(
    (a) => !a.resolved && a.anchor?.kind === "point",
  );

  function handleImageClick(e: MouseEvent<HTMLDivElement>) {
    if (!pinMode) {
      setLightbox(true);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(
      0,
      Math.min(100, ((e.clientX - rect.left) / rect.width) * 100),
    );
    const y = Math.max(
      0,
      Math.min(100, ((e.clientY - rect.top) / rect.height) * 100),
    );
    onAnnotate({
      kind: "point",
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
    });
    setPinMode(false);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-[11px] text-muted-foreground">
          {block.src}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant={pinMode ? "secondary" : "ghost"}
            size="sm"
            className="h-6 gap-1 px-2 text-[11px]"
            onClick={() => setPinMode((v) => !v)}
          >
            <Icon name="Pin" className="size-3" />
            {pinMode ? "Click image to pin…" : "Pin note"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label="Expand image"
            onClick={() => setLightbox(true)}
          >
            <Icon name="Maximize2" className="size-3" />
          </Button>
        </div>
      </div>

      {loadError ? (
        <div className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
          Could not load image: <code className="font-mono">{block.src}</code>
        </div>
      ) : (
        <div
          data-no-sidebar-swipe
          data-no-secondary-panel-swipe
          onClick={handleImageClick}
          className={`relative inline-block w-full overflow-hidden rounded-md border border-border/60 bg-muted/20 ${
            pinMode ? "cursor-crosshair ring-2 ring-primary/50" : "cursor-zoom-in"
          }`}
        >
          <img
            src={url}
            alt={block.alt ?? block.title ?? "Scratchpad image"}
            onError={() => setLoadError(true)}
            className="block max-h-96 w-full object-contain"
          />
          {pointNotes.map((note, idx) => {
            if (note.anchor?.kind !== "point") return null;
            const isHighlighted =
              annotationUi?.hoveredAnnotationIds.includes(note.id) ||
              annotationUi?.focusedAnnotationIds.includes(note.id);
            return (
              <button
                key={note.id}
                type="button"
                data-scratchpad-anchor={anchorKey(note.anchor)}
                title={note.body}
                onMouseEnter={() => annotationUi?.setHoveredAnnotationIds([note.id])}
                onMouseLeave={() => annotationUi?.setHoveredAnnotationIds([])}
                onClick={(e) => {
                  e.stopPropagation();
                  annotationUi?.onPinClick(
                    block.id,
                    note.anchor!,
                    [note],
                    e.currentTarget,
                  );
                }}
                style={{
                  left: `${note.anchor.x}%`,
                  top: `${note.anchor.y}%`,
                }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 flex size-5 items-center justify-center rounded-full rounded-bl-[3px] border border-background bg-primary text-[10px] font-bold text-primary-foreground shadow transition hover:scale-110 ${
                  isHighlighted ? "scale-125 ring-2 ring-primary/50" : ""
                }`}
              >
                {idx + 1}
              </button>
            );
          })}
        </div>
      )}

      {block.caption && (
        <p className="text-xs text-muted-foreground">{block.caption}</p>
      )}

      {lightbox && !loadError && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/90 p-6 backdrop-blur-xs"
          onClick={() => setLightbox(false)}
        >
          <img
            src={url}
            alt={block.alt ?? block.title ?? "Scratchpad image"}
            className="max-h-full max-w-full rounded-lg border border-border shadow-lg"
          />
        </div>
      )}
    </div>
  );
}
