import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type MouseEvent,
} from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button, Icon, Input } from "../primitives.tsx";
import { ZoomPanLightbox } from "../ZoomPanLightbox.tsx";
import {
  NOTE_IMAGE_PREFIX,
  type AnnotationAnchor,
  type ScratchpadAnnotation,
  type ScratchpadBlock,
} from "@arthurnw/scratchpad-core/schema";
import { anchorKey, useAnnotationUi } from "../AnchorNotePin.tsx";

type ImageBlockData = Extract<ScratchpadBlock, { type: "image" }>;

interface ImageBlockProps {
  threadId: string;
  block: ImageBlockData;
  editMode?: boolean;
  themeVars?: Record<string, string>;
  annotations: ScratchpadAnnotation[];
  onUpdateBlock?: (next: ImageBlockData) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

export function ImageBlock({
  threadId,
  block,
  editMode = false,
  themeVars,
  annotations,
  onUpdateBlock,
  onAnnotate,
}: ImageBlockProps) {
  const { transport, onToastError } = useScratchpadAdapter();
  const annotationUi = useAnnotationUi();
  const [pinMode, setPinMode] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [urlDraft, setUrlDraft] = useState(block.src);
  const [captionDraft, setCaptionDraft] = useState(block.caption ?? "");
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLoadError(false);
    setUrlDraft(block.src);
  }, [block.src]);

  useEffect(() => {
    setCaptionDraft(block.caption ?? "");
  }, [block.caption]);

  const hasSrc = block.src.trim().length > 0;
  const url = hasSrc
    ? block.src.startsWith(NOTE_IMAGE_PREFIX)
      ? transport.resolveNoteImageUrl(block.src)
      : transport.resolveImageUrl(threadId, block.src)
    : "";
  const pointNotes = annotations.filter(
    (a) => !a.resolved && a.anchor?.kind === "point",
  );

  async function handleImageFile(file: File) {
    if (!onUpdateBlock) return;
    if (!file.type.startsWith("image/")) {
      onToastError("Please choose an image file");
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const { path } = await transport.uploadNoteImage(threadId, dataUrl);
      onUpdateBlock({ ...block, src: path });
      setReplacing(false);
      setLoadError(false);
    } catch (error) {
      onToastError("Could not upload image", error);
    } finally {
      setUploading(false);
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLDivElement>) {
    if (!onUpdateBlock) return;
    const item = Array.from(e.clipboardData?.items ?? []).find((it) =>
      it.type.startsWith("image/"),
    );
    const file = item?.getAsFile();
    if (file) {
      e.preventDefault();
      void handleImageFile(file);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    if (!onUpdateBlock) return;
    const file = Array.from(e.dataTransfer?.files ?? []).find((f) =>
      f.type.startsWith("image/"),
    );
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    void handleImageFile(file);
  }

  function commitCaption() {
    if (!onUpdateBlock) return;
    const trimmed = captionDraft.trim();
    if (trimmed === (block.caption ?? "")) return;
    const next = { ...block };
    if (trimmed) next.caption = trimmed;
    else delete next.caption;
    onUpdateBlock(next);
  }

  if ((!hasSrc || replacing) && onUpdateBlock) {
    return (
      <div className="space-y-2.5" onPaste={handlePaste}>
        <div
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
              e.preventDefault();
              e.stopPropagation();
              setDragOver(true);
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-7 text-center transition-colors ${
            dragOver
              ? "border-primary bg-primary/5 text-foreground"
              : "border-border bg-muted/20 text-muted-foreground hover:border-primary/50 hover:text-foreground"
          }`}
        >
          <Icon name="Image" className="size-5 opacity-70" />
          <div className="text-xs font-medium text-foreground">
            {uploading
              ? "Uploading image…"
              : "Drop an image, paste (⌘V), or click to choose"}
          </div>
          <div className="text-[11px] text-muted-foreground">
            PNG, JPG, GIF, WebP
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImageFile(file);
              e.target.value = "";
            }}
          />
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = urlDraft.trim();
            if (!trimmed) return;
            onUpdateBlock({ ...block, src: trimmed });
            setReplacing(false);
            setLoadError(false);
          }}
          className="flex items-center gap-1.5"
        >
          <Input
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder="Or paste an image URL or repo file path…"
            className="h-7 font-mono text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            className="h-7 shrink-0 px-2.5 text-xs"
            disabled={!urlDraft.trim()}
          >
            Set
          </Button>
          {replacing && hasSrc && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 shrink-0 px-2 text-xs"
              onClick={() => setReplacing(false)}
            >
              Cancel
            </Button>
          )}
        </form>
      </div>
    );
  }

  if (!hasSrc) {
    return (
      <div className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs italic text-muted-foreground">
        No image set.
      </div>
    );
  }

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
          {editMode && onUpdateBlock && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={() => setReplacing(true)}
            >
              Replace
            </Button>
          )}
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

      {editMode && onUpdateBlock ? (
        <Input
          value={captionDraft}
          onChange={(e) => setCaptionDraft(e.target.value)}
          onBlur={commitCaption}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          placeholder="Add caption (optional)…"
          className="h-7 text-xs"
        />
      ) : (
        block.caption && (
          <p className="text-xs text-muted-foreground">{block.caption}</p>
        )
      )}

      <ZoomPanLightbox
        open={lightbox && !loadError}
        onClose={() => setLightbox(false)}
        title={block.title ?? block.alt ?? block.src}
        caption={block.caption}
        themeVars={themeVars}
      >
        <img
          src={url}
          alt={block.alt ?? block.title ?? "Scratchpad image"}
          draggable={false}
          className="block max-h-[82vh] max-w-[92vw] rounded-lg border border-border object-contain shadow-lg select-none"
        />
      </ZoomPanLightbox>
    </div>
  );
}
