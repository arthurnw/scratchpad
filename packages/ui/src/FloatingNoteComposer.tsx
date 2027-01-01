import { useEffect, useState, type ClipboardEvent } from "react";
import { useScratchpadAdapter } from "./adapter.tsx";
import { Button, Icon } from "./primitives.tsx";
import { formatAnchorLabel } from "@arthurnw/scratchpad-core/format";
import type { AnnotationAnchor } from "@arthurnw/scratchpad-core/schema";
import { FLOATING_COMPOSER_ATTR } from "./rectBridge.ts";

export interface FloatingComposeRequest {
  blockId: string;
  scopeLabel: string;
  anchor: AnnotationAnchor;
  /** Viewport coordinates near where the user clicked or selected */
  point?: { x: number; y: number };
  /** Optional async PNG data-URL capture (e.g. auto-cropped area screenshot) */
  captureSnapshot?: () => Promise<string | null>;
}

interface FloatingNoteComposerProps {
  threadId: string;
  request: FloatingComposeRequest;
  onCancel: () => void;
  onSubmit: (
    body: string,
    anchor: AnnotationAnchor,
    images?: string[],
  ) => Promise<void>;
}

export function FloatingNoteComposer({
  threadId,
  request,
  onCancel,
  onSubmit,
}: FloatingNoteComposerProps) {
  const { transport, onToastError } = useScratchpadAdapter();

  const [draft, setDraft] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lineStart, setLineStart] = useState<number>(
    request.anchor.kind === "lines" ? request.anchor.start : 1,
  );
  const [lineEnd, setLineEnd] = useState<number>(
    request.anchor.kind === "lines" ? request.anchor.end : 1,
  );

  useEffect(() => {
    if (request.anchor.kind === "lines") {
      setLineStart(request.anchor.start);
      setLineEnd(request.anchor.end);
    }
  }, [request.anchor]);

  useEffect(() => {
    setImages([]);
    if (!request.captureSnapshot) {
      setCapturing(false);
      return;
    }
    let cancelled = false;
    setCapturing(true);
    void request
      .captureSnapshot()
      .then(async (dataUrl) => {
        if (cancelled || !dataUrl) return;
        const uploaded = await transport.uploadNoteImage(threadId, dataUrl);
        if (!cancelled && uploaded?.path) {
          setImages((prev) =>
            prev.includes(uploaded.path) ? prev : [uploaded.path, ...prev],
          );
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setCapturing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [request, threadId, transport]);

  // Clamp floating card cleanly within the viewport near the selection/click
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const cardW = Math.min(340, Math.max(240, vw - 24));
  const cardH = 210;
  const rawX = request.point ? request.point.x - cardW / 2 : vw - cardW - 24;
  const rawY = request.point ? request.point.y + 12 : 84;
  const left = Math.max(12, Math.min(vw - cardW - 12, rawX));
  const top =
    rawY + cardH > vh - 12
      ? Math.max(12, (request.point?.y ?? vh / 2) - cardH - 12)
      : Math.max(12, rawY);

  async function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length === 0) return;

    e.preventDefault();
    if (images.length >= 4) {
      onToastError("Maximum 4 screenshots per note");
      return;
    }

    setUploading(true);
    try {
      const remaining = 4 - images.length;
      for (const file of imageFiles.slice(0, remaining)) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () =>
            reject(new Error("Failed to read clipboard image"));
          reader.readAsDataURL(file);
        });
        const uploaded = await transport.uploadNoteImage(threadId, dataUrl);
        setImages((prev) => [...prev, uploaded.path]);
      }
    } catch (err) {
      onToastError("Could not attach screenshot", err);
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit() {
    const trimmed = draft.trim();
    if (!trimmed && images.length === 0) return;
    setSubmitting(true);
    try {
      const resolvedAnchor: AnnotationAnchor =
        request.anchor.kind === "lines"
          ? {
              kind: "lines",
              start: Math.max(1, Math.min(lineStart, lineEnd)),
              end: Math.max(1, Math.max(lineStart, lineEnd)),
            }
          : request.anchor;
      await onSubmit(
        trimmed || "(screenshot attached)",
        resolvedAnchor,
        images.length > 0 ? images : undefined,
      );
      setDraft("");
      setImages([]);
      onCancel();
    } finally {
      setSubmitting(false);
    }
  }

  const anchorLabel = formatAnchorLabel(request.anchor);

  return (
    <div
      {...{ [FLOATING_COMPOSER_ATTR]: "" }}
      style={{ position: "fixed", left, top, width: cardW, zIndex: 50 }}
      className="rounded-lg border border-primary/50 bg-card p-3 text-card-foreground shadow-xl ring-1 ring-border/50"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        {request.anchor.kind === "lines" ? (
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <Icon name="Pin" className="size-3 shrink-0 text-primary" />
            <span className="truncate max-w-28">{request.scopeLabel}</span>
            <span>L</span>
            <input
              type="number"
              min={1}
              value={lineStart}
              onChange={(e) =>
                setLineStart(Math.max(1, Number(e.target.value) || 1))
              }
              aria-label="Start line"
              className="h-5 w-12 rounded border border-input bg-background px-1 text-center text-[11px] text-foreground"
            />
            <span>–</span>
            <input
              type="number"
              min={1}
              value={lineEnd}
              onChange={(e) =>
                setLineEnd(Math.max(1, Number(e.target.value) || 1))
              }
              aria-label="End line"
              className="h-5 w-12 rounded border border-input bg-background px-1 text-center text-[11px] text-foreground"
            />
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <Icon name="Pin" className="size-3 shrink-0 text-primary" />
            <span className="truncate">
              {request.anchor.kind === "rect"
                ? `${request.scopeLabel} — Selected area`
                : request.anchor.kind !== "quote" && anchorLabel
                  ? `${request.scopeLabel} — ${anchorLabel}`
                  : request.scopeLabel}
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close note composer"
          className="text-muted-foreground hover:text-foreground"
        >
          <Icon name="X" className="size-3.5" />
        </button>
      </div>

      {request.anchor.kind === "quote" && (
        <blockquote className="mb-2 max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded-r border-l-2 border-primary/60 bg-muted/40 px-2.5 py-1.5 text-xs leading-relaxed text-foreground/90">
          “{request.anchor.quote}”
        </blockquote>
      )}

      {request.anchor.kind === "rect" && request.anchor.excerpt && (
        <blockquote className="mb-2 max-h-20 overflow-y-auto whitespace-pre-wrap break-words rounded-r border-l-2 border-primary/60 bg-muted/40 px-2.5 py-1.5 text-[11px] leading-relaxed text-foreground/85">
          “{request.anchor.excerpt}”
        </blockquote>
      )}

      <textarea
        autoFocus
        rows={3}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onPaste={(e) => void handlePaste(e)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void handleSubmit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
        placeholder="Add a note or ⌘V a screenshot… (⌘Enter to save)"
        className="w-full resize-none rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
      />

      {images.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {images.map((imgPath) => (
            <div
              key={imgPath}
              className="relative overflow-hidden rounded border border-border"
            >
              <img
                src={transport.resolveNoteImageUrl(imgPath)}
                alt="Attached screenshot"
                className="h-11 max-w-20 object-cover"
              />
              <button
                type="button"
                aria-label="Remove screenshot"
                onClick={() =>
                  setImages((prev) => prev.filter((p) => p !== imgPath))
                }
                className="absolute top-0.5 right-0.5 flex size-4 items-center justify-center rounded-full bg-background/90 text-[10px] text-foreground shadow"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[10px] text-muted-foreground">
          {capturing
            ? "Capturing area…"
            : uploading
              ? "Uploading…"
              : "⌘V pastes screenshots"}
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-6 px-2.5 text-xs"
            disabled={
              submitting ||
              uploading ||
              capturing ||
              (!draft.trim() && images.length === 0)
            }
            onClick={() => void handleSubmit()}
          >
            Save note
          </Button>
        </div>
      </div>
    </div>
  );
}
