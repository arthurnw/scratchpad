import { useEffect, useState, type ClipboardEvent } from "react";
import { useScratchpadAdapter } from "./adapter.tsx";
import { Button, Icon } from "./primitives.tsx";
import { ZoomPanLightbox } from "./ZoomPanLightbox.tsx";
import { formatAnchorLabel } from "@arthurnw/scratchpad-core/format";
import type { AnnotationAnchor, ScratchpadAnnotation } from "@arthurnw/scratchpad-core/schema";
import { useAnnotationUi } from "./AnchorNotePin.tsx";

export interface AnnotationComposerState {
  blockId: string;
  anchor?: AnnotationAnchor;
}

interface AnnotationThreadProps {
  threadId: string;
  scopeLabel?: string;
  annotations: ScratchpadAnnotation[];
  showResolved: boolean;
  onResolve: (annotationId: string, resolved: boolean) => void;
  onDelete: (annotationId: string) => void;
  onReply?: (
    annotationId: string,
    body: string,
    images?: string[],
  ) => Promise<void>;
  onEdit?: (
    annotationId: string,
    body: string,
    images?: string[],
  ) => Promise<void>;
  onEditReply?: (
    annotationId: string,
    replyId: string,
    body: string,
    images?: string[],
  ) => Promise<void>;
  composingAnchor?: AnnotationAnchor | null;
  onCancelCompose?: () => void;
  onSubmitCompose?: (
    body: string,
    anchor?: AnnotationAnchor,
    images?: string[],
  ) => Promise<void>;
}

function sameImages(a: string[] | undefined, b: string[]): boolean {
  const prev = a ?? [];
  return prev.length === b.length && prev.every((v, i) => v === b[i]);
}

export function AnnotationThread({
  threadId,
  scopeLabel,
  annotations,
  showResolved,
  onResolve,
  onDelete,
  onReply,
  onEdit,
  onEditReply,
  composingAnchor,
  onCancelCompose,
  onSubmitCompose,
}: AnnotationThreadProps) {
  const { transport, onToastError } = useScratchpadAdapter();
  const annotationUi = useAnnotationUi();

  const [draft, setDraft] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lineStart, setLineStart] = useState<number>(1);
  const [lineEnd, setLineEnd] = useState<number>(1);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyImages, setReplyImages] = useState<string[]>([]);
  const [uploadingReply, setUploadingReply] = useState(false);
  const [submittingReply, setSubmittingReply] = useState(false);

  const [editingTarget, setEditingTarget] = useState<
    | { kind: "note"; noteId: string }
    | { kind: "reply"; noteId: string; replyId: string }
    | null
  >(null);
  const [editDraft, setEditDraft] = useState("");
  const [editImages, setEditImages] = useState<string[]>([]);
  const [uploadingEdit, setUploadingEdit] = useState(false);
  const [submittingEdit, setSubmittingEdit] = useState(false);

  useEffect(() => {
    if (composingAnchor?.kind === "lines") {
      setLineStart(composingAnchor.start);
      setLineEnd(composingAnchor.end);
    }
  }, [composingAnchor]);

  const visible = annotations.filter((a) => showResolved || !a.resolved);
  const isComposing = composingAnchor !== undefined && composingAnchor !== null;

  if (visible.length === 0 && !isComposing) return null;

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
          reader.onerror = () => reject(new Error("Failed to read clipboard image"));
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

  async function handleReplyPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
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
    if (replyImages.length >= 4) {
      onToastError("Maximum 4 screenshots per reply");
      return;
    }

    setUploadingReply(true);
    try {
      const remaining = 4 - replyImages.length;
      for (const file of imageFiles.slice(0, remaining)) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () =>
            reject(new Error("Failed to read clipboard image"));
          reader.readAsDataURL(file);
        });
        const uploaded = await transport.uploadNoteImage(threadId, dataUrl);
        setReplyImages((prev) => [...prev, uploaded.path]);
      }
    } catch (err) {
      onToastError("Could not attach screenshot", err);
    } finally {
      setUploadingReply(false);
    }
  }

  async function handleEditPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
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
    if (editImages.length >= 4) {
      onToastError("Maximum 4 screenshots per note");
      return;
    }

    setUploadingEdit(true);
    try {
      const remaining = 4 - editImages.length;
      for (const file of imageFiles.slice(0, remaining)) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () =>
            reject(new Error("Failed to read clipboard image"));
          reader.readAsDataURL(file);
        });
        const uploaded = await transport.uploadNoteImage(threadId, dataUrl);
        setEditImages((prev) => [...prev, uploaded.path]);
      }
    } catch (err) {
      onToastError("Could not attach screenshot", err);
    } finally {
      setUploadingEdit(false);
    }
  }

  function startEditNote(note: ScratchpadAnnotation) {
    setEditingTarget({ kind: "note", noteId: note.id });
    setEditDraft(note.body);
    setEditImages(note.images ? [...note.images] : []);
  }

  function startEditReply(
    noteId: string,
    replyId: string,
    body: string,
    imgs?: string[],
  ) {
    setEditingTarget({ kind: "reply", noteId, replyId });
    setEditDraft(body);
    setEditImages(imgs ? [...imgs] : []);
  }

  function cancelEdit() {
    setEditingTarget(null);
    setEditDraft("");
    setEditImages([]);
  }

  async function saveEditNote(note: ScratchpadAnnotation) {
    if (!onEdit) return;
    const trimmed = editDraft.trim();
    if (!trimmed && editImages.length === 0) return;
    const nextBody = trimmed || "(screenshot attached)";
    if (nextBody === note.body && sameImages(note.images, editImages)) {
      cancelEdit();
      return;
    }
    setSubmittingEdit(true);
    try {
      await onEdit(note.id, nextBody, editImages);
      cancelEdit();
    } finally {
      setSubmittingEdit(false);
    }
  }

  async function saveEditReply(
    noteId: string,
    replyId: string,
    prevBody: string,
    prevImages?: string[],
  ) {
    if (!onEditReply) return;
    const trimmed = editDraft.trim();
    if (!trimmed && editImages.length === 0) return;
    const nextBody = trimmed || "(screenshot attached)";
    if (nextBody === prevBody && sameImages(prevImages, editImages)) {
      cancelEdit();
      return;
    }
    setSubmittingEdit(true);
    try {
      await onEditReply(noteId, replyId, nextBody, editImages);
      cancelEdit();
    } finally {
      setSubmittingEdit(false);
    }
  }

  async function handleSubmit() {
    const trimmed = draft.trim();
    if ((!trimmed && images.length === 0) || !onSubmitCompose) return;
    setSubmitting(true);
    try {
      const resolvedAnchor: AnnotationAnchor | undefined =
        composingAnchor?.kind === "lines"
          ? {
              kind: "lines",
              start: Math.max(1, Math.min(lineStart, lineEnd)),
              end: Math.max(1, Math.max(lineStart, lineEnd)),
            }
          : composingAnchor ?? undefined;
      await onSubmitCompose(
        trimmed || "(screenshot attached)",
        resolvedAnchor,
        images.length > 0 ? images : undefined,
      );
      setDraft("");
      setImages([]);
      onCancelCompose?.();
    } finally {
      setSubmitting(false);
    }
  }

  const anchorDisplay = composingAnchor
    ? formatAnchorLabel(composingAnchor)
    : null;

  return (
    <div className="mt-1.5 rounded-md border border-border/60 bg-muted/30 px-2.5 py-2 space-y-2">
      {visible.map((note) => {
        const anchorLabel = formatAnchorLabel(note.anchor);
        const isEditingNote =
          editingTarget?.kind === "note" && editingTarget.noteId === note.id;
        const isActive =
          annotationUi?.hoveredAnnotationIds.includes(note.id) ||
          annotationUi?.focusedAnnotationIds.includes(note.id);
        return (
          <div
            key={note.id}
            data-inline-note-id={note.id}
            onMouseEnter={() => annotationUi?.setHoveredAnnotationIds([note.id])}
            onMouseLeave={() => annotationUi?.setHoveredAnnotationIds([])}
            className={`group flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-all ${
              isActive
                ? "border-primary/70 bg-background text-foreground ring-2 ring-primary/30 shadow-2xs"
                : note.resolved
                  ? "border-border/40 bg-background/40 text-muted-foreground opacity-75"
                  : note.author === "agent"
                    ? "border-primary/30 bg-primary/5 text-foreground"
                    : "border-border bg-background text-foreground"
            }`}
          >
            <Icon
              name={note.author === "agent" ? "Bot" : "MessageSquare"}
              className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
            />
            <div className="min-w-0 flex-1 space-y-1">
              {anchorLabel && (
                <div className="truncate font-mono text-[11px] text-muted-foreground">
                  {anchorLabel}
                </div>
              )}
              {isEditingNote ? (
                <div className="space-y-1.5">
                  <textarea
                    autoFocus
                    rows={Math.max(2, Math.min(8, editDraft.split("\n").length))}
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    onPaste={(e) => void handleEditPaste(e)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        void saveEditNote(note);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        cancelEdit();
                      }
                    }}
                    placeholder="Edit note or ⌘V screenshot… (⌘Enter to save)"
                    className="w-full resize-y rounded border border-input bg-background px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                  {editImages.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {editImages.map((imgPath) => (
                        <div
                          key={imgPath}
                          className="relative overflow-hidden rounded border border-border"
                        >
                          <img
                            src={transport.resolveNoteImageUrl(imgPath)}
                            alt="Attached screenshot"
                            className="h-12 max-w-24 object-cover"
                          />
                          <button
                            type="button"
                            aria-label="Remove screenshot"
                            onClick={() =>
                              setEditImages((prev) =>
                                prev.filter((p) => p !== imgPath),
                              )
                            }
                            className="absolute top-0.5 right-0.5 flex size-4 items-center justify-center rounded-full bg-background/90 text-[10px] text-foreground shadow"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] text-muted-foreground">
                      {uploadingEdit ? "Uploading…" : "⌘Enter to save · Esc to cancel"}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-5 px-1.5 text-[10px]"
                        onClick={cancelEdit}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-5 px-2 text-[10px]"
                        disabled={
                          submittingEdit ||
                          uploadingEdit ||
                          (!editDraft.trim() && editImages.length === 0)
                        }
                        onClick={() => void saveEditNote(note)}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className="whitespace-pre-wrap break-words leading-relaxed">
                    {note.body}
                    {note.updatedAt && (
                      <span className="ml-1.5 text-[10px] text-muted-foreground">
                        (edited)
                      </span>
                    )}
                  </div>
                  {note.images && note.images.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {note.images.map((imgPath) => {
                        const url = transport.resolveNoteImageUrl(imgPath);
                        return (
                          <button
                            key={imgPath}
                            type="button"
                            onClick={() => setLightboxUrl(url)}
                            className="overflow-hidden rounded border border-border/70 bg-muted/40 transition hover:ring-1 hover:ring-primary"
                          >
                            <img
                              src={url}
                              alt="Note screenshot"
                              className="h-14 max-w-28 object-cover"
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
              {(note.replies ?? []).length > 0 && (
                <div className="mt-1.5 space-y-1 border-t border-border/40 pt-1.5">
                  {(note.replies ?? []).map((rep) => {
                    const isEditingReply =
                      editingTarget?.kind === "reply" &&
                      editingTarget.noteId === note.id &&
                      editingTarget.replyId === rep.id;
                    return (
                      <div
                        key={rep.id}
                        className={`group/reply border-l-2 pl-2 text-[11px] leading-relaxed ${
                          rep.author === "agent"
                            ? "border-primary/60 text-foreground"
                            : "border-border text-foreground"
                        }`}
                      >
                        {isEditingReply ? (
                          <div className="space-y-1">
                            <textarea
                              autoFocus
                              rows={Math.max(
                                2,
                                Math.min(6, editDraft.split("\n").length),
                              )}
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onPaste={(e) => void handleEditPaste(e)}
                              onKeyDown={(e) => {
                                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                  e.preventDefault();
                                  void saveEditReply(
                                    note.id,
                                    rep.id,
                                    rep.body,
                                    rep.images,
                                  );
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  cancelEdit();
                                }
                              }}
                              placeholder="Edit reply… (⌘Enter to save)"
                              className="w-full resize-y rounded border border-input bg-background px-2 py-1 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                            />
                            {editImages.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {editImages.map((imgPath) => (
                                  <div
                                    key={imgPath}
                                    className="relative overflow-hidden rounded border border-border"
                                  >
                                    <img
                                      src={transport.resolveNoteImageUrl(imgPath)}
                                      alt="Attached screenshot"
                                      className="h-10 max-w-20 object-cover"
                                    />
                                    <button
                                      type="button"
                                      aria-label="Remove screenshot"
                                      onClick={() =>
                                        setEditImages((prev) =>
                                          prev.filter((p) => p !== imgPath),
                                        )
                                      }
                                      className="absolute top-0.5 right-0.5 flex size-3.5 items-center justify-center rounded-full bg-background/90 text-[9px] text-foreground shadow"
                                    >
                                      ×
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[9px] text-muted-foreground">
                                {uploadingEdit ? "Uploading…" : "⌘Enter · Esc"}
                              </span>
                              <div className="flex gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-5 px-1.5 text-[10px]"
                                  onClick={cancelEdit}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-5 px-2 text-[10px]"
                                  disabled={
                                    submittingEdit ||
                                    uploadingEdit ||
                                    (!editDraft.trim() && editImages.length === 0)
                                  }
                                  onClick={() =>
                                    void saveEditReply(
                                      note.id,
                                      rep.id,
                                      rep.body,
                                      rep.images,
                                    )
                                  }
                                >
                                  Save
                                </Button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-1">
                            <div className="min-w-0 flex-1">
                              <span className="font-medium text-muted-foreground">
                                {rep.author === "agent" ? "Agent: " : "You: "}
                              </span>
                              <span className="whitespace-pre-wrap break-words">
                                {rep.body}
                              </span>
                              {rep.updatedAt && (
                                <span className="ml-1 text-[9px] text-muted-foreground">
                                  (edited)
                                </span>
                              )}
                              {rep.images && rep.images.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {rep.images.map((imgPath) => {
                                    const url =
                                      transport.resolveNoteImageUrl(imgPath);
                                    return (
                                      <button
                                        key={imgPath}
                                        type="button"
                                        onClick={() => setLightboxUrl(url)}
                                        className="overflow-hidden rounded border border-border/70 bg-muted/40 transition hover:ring-1 hover:ring-primary"
                                      >
                                        <img
                                          src={url}
                                          alt="Reply screenshot"
                                          className="h-10 max-w-20 object-cover"
                                        />
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                            {onEditReply && rep.author === "user" && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="sp-hover-action size-5 shrink-0 opacity-70 transition-opacity focus-visible:opacity-100 sm:opacity-0 sm:group-hover/reply:opacity-100"
                                aria-label="Edit reply"
                                onClick={() =>
                                  startEditReply(
                                    note.id,
                                    rep.id,
                                    rep.body,
                                    rep.images,
                                  )
                                }
                              >
                                <Icon name="Pencil" className="size-2.5" />
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {onReply && (
                <div className="pt-1">
                  {replyingId === note.id ? (
                    <div className="space-y-1">
                      <textarea
                        autoFocus
                        rows={2}
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        onPaste={(e) => void handleReplyPaste(e)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                            e.preventDefault();
                            if (!replyDraft.trim() && replyImages.length === 0) return;
                            setSubmittingReply(true);
                            void onReply(
                              note.id,
                              replyDraft.trim() || "(screenshot attached)",
                              replyImages.length > 0 ? replyImages : undefined,
                            ).finally(() => {
                              setSubmittingReply(false);
                              setReplyDraft("");
                              setReplyImages([]);
                              setReplyingId(null);
                            });
                          } else if (e.key === "Escape") {
                            setReplyingId(null);
                            setReplyDraft("");
                            setReplyImages([]);
                          }
                        }}
                        placeholder="Reply or ⌘V screenshot… (⌘Enter)"
                        className="w-full resize-none rounded border border-input bg-background px-2 py-1 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                      {replyImages.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {replyImages.map((imgPath) => (
                            <div
                              key={imgPath}
                              className="relative overflow-hidden rounded border border-border"
                            >
                              <img
                                src={transport.resolveNoteImageUrl(imgPath)}
                                alt="Attached screenshot"
                                className="h-10 max-w-20 object-cover"
                              />
                              <button
                                type="button"
                                aria-label="Remove screenshot"
                                onClick={() =>
                                  setReplyImages((prev) =>
                                    prev.filter((p) => p !== imgPath),
                                  )
                                }
                                className="absolute top-0.5 right-0.5 flex size-3.5 items-center justify-center rounded-full bg-background/90 text-[9px] text-foreground shadow"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[9px] text-muted-foreground">
                          {uploadingReply ? "Uploading…" : "⌘V screenshot"}
                        </span>
                        <div className="flex gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-5 px-1.5 text-[10px]"
                            onClick={() => {
                              setReplyingId(null);
                              setReplyDraft("");
                              setReplyImages([]);
                            }}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            className="h-5 px-2 text-[10px]"
                            disabled={
                              submittingReply ||
                              uploadingReply ||
                              (!replyDraft.trim() && replyImages.length === 0)
                            }
                            onClick={() => {
                              if (!replyDraft.trim() && replyImages.length === 0) return;
                              setSubmittingReply(true);
                              void onReply(
                                note.id,
                                replyDraft.trim() || "(screenshot attached)",
                                replyImages.length > 0 ? replyImages : undefined,
                              ).finally(() => {
                                setSubmittingReply(false);
                                setReplyDraft("");
                                setReplyImages([]);
                                setReplyingId(null);
                              });
                            }}
                          >
                            Reply
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setReplyingId(note.id);
                        setReplyDraft("");
                        setReplyImages([]);
                      }}
                      className="block w-full rounded px-1.5 py-1 text-left text-[11px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                    >
                      {note.resolved ? "Reply to reopen…" : "Reply…"}
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
              {onEdit && note.author === "user" && !isEditingNote && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  aria-label="Edit note"
                  onClick={() => startEditNote(note)}
                >
                  <Icon name="Pencil" className="size-3" />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label={note.resolved ? "Reopen note" : "Resolve note"}
                onClick={() => onResolve(note.id, !note.resolved)}
              >
                <Icon
                  name={note.resolved ? "RotateCcw" : "Check"}
                  className="size-3"
                />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6 text-muted-foreground hover:text-destructive"
                aria-label="Delete note"
                onClick={() => onDelete(note.id)}
              >
                <Icon name="Trash2" className="size-3" />
              </Button>
            </div>
          </div>
        );
      })}

      {isComposing && (
        <div className="space-y-1.5 rounded-md border border-primary/40 bg-background p-2">
          {composingAnchor.kind === "lines" ? (
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
              <Icon name="Pin" className="size-3 shrink-0" />
              {scopeLabel && <span>{scopeLabel} ·</span>}
              <span>Lines</span>
              <input
                type="number"
                min={1}
                value={lineStart}
                onChange={(e) =>
                  setLineStart(Math.max(1, Number(e.target.value) || 1))
                }
                aria-label="Start line"
                className="h-5 w-14 rounded border border-input bg-transparent px-1 text-center text-[11px] text-foreground"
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
                className="h-5 w-14 rounded border border-input bg-transparent px-1 text-center text-[11px] text-foreground"
              />
            </div>
          ) : (
            <div className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
              <Icon name="Pin" className="size-3 shrink-0" />
              <span className="truncate">
                {anchorDisplay
                  ? scopeLabel
                    ? `${scopeLabel} — ${anchorDisplay}`
                    : anchorDisplay
                  : scopeLabel
                    ? `Block: ${scopeLabel}`
                    : "Block note"}
              </span>
            </div>
          )}

          <textarea
            autoFocus
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => void handlePaste(e)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSubmit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setImages([]);
                onCancelCompose?.();
              }
            }}
            placeholder="Add a note or paste a screenshot… (⌘Enter to save)"
            className="w-full resize-none rounded border border-input bg-transparent px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />

          {images.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {images.map((imgPath) => (
                <div
                  key={imgPath}
                  className="group/thumb relative overflow-hidden rounded border border-border"
                >
                  <img
                    src={transport.resolveNoteImageUrl(imgPath)}
                    alt="Attached screenshot"
                    className="h-12 max-w-24 object-cover"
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

          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[10px] text-muted-foreground">
              {uploading ? "Uploading screenshot…" : "Tip: ⌘V to paste a screenshot"}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => {
                  setDraft("");
                  setImages([]);
                  onCancelCompose?.();
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-6 px-2.5 text-xs"
                disabled={submitting || uploading || (!draft.trim() && images.length === 0)}
                onClick={() => void handleSubmit()}
              >
                Save note
              </Button>
            </div>
          </div>
        </div>
      )}

      <ZoomPanLightbox
        open={lightboxUrl !== null}
        onClose={() => setLightboxUrl(null)}
        title="Note screenshot"
      >
        {lightboxUrl && (
          <img
            src={lightboxUrl}
            alt="Note screenshot"
            draggable={false}
            className="block max-h-[82vh] max-w-[92vw] rounded-lg border border-border object-contain shadow-lg select-none"
          />
        )}
      </ZoomPanLightbox>
    </div>
  );
}
