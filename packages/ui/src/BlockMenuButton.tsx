import { useEffect, useRef, useState } from "react";
import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";
import { downloadStandaloneHtmlBlock } from "./blocks/HtmlBlock.tsx";
import { Button, Icon } from "./primitives.tsx";

export function BlockMenuButton({
  block,
  themeVars,
  onExportBlock,
  onRemoveBlock,
  onCopyText,
  onToastSuccess,
}: {
  block: ScratchpadBlock;
  themeVars: Record<string, string>;
  onExportBlock?: () => void;
  onRemoveBlock?: () => void;
  onCopyText: (text: string) => Promise<boolean>;
  onToastSuccess: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const copyableSource =
    block.type === "html"
      ? { label: "Copy HTML", text: block.html }
      : block.type === "markdown"
        ? { label: "Copy Markdown", text: block.content }
        : block.type === "diagram"
          ? { label: "Copy Mermaid", text: block.mermaid }
          : block.type === "code" && block.content
            ? { label: "Copy code", text: block.content }
            : block.type === "diff"
              ? { label: "Copy patch", text: block.patch }
              : null;

  return (
    <div ref={menuRef} className="relative">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-5 w-5 p-0 text-xs text-muted-foreground opacity-60 transition-opacity hover:text-foreground group-hover/block:opacity-100"
        aria-label="Block actions"
        onClick={() => setOpen((v) => !v)}
      >
        ⋯
      </Button>
      {open && (
        <div className="absolute right-0 top-6 z-40 w-48 rounded-lg border border-border bg-card p-1 text-xs text-card-foreground shadow-lg">
          <button
            type="button"
            title={`Copy block ID: ${block.id}`}
            onClick={() => {
              setOpen(false);
              void onCopyText(block.id).then((ok) => {
                if (ok) {
                  onToastSuccess(`Copied block ID: ${block.id}`);
                }
              });
            }}
            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <span className="min-w-0 truncate font-mono text-[11px]">
              #{block.id}
            </span>
            <Icon name="Copy" className="size-3 shrink-0 opacity-70" />
          </button>
          <div className="my-1 h-px bg-border/60" />
          {block.type === "html" ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                downloadStandaloneHtmlBlock(block, themeVars);
                onToastSuccess("Exported HTML block");
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Icon
                name="Download"
                fallback="ArrowDown"
                className="size-3.5 shrink-0"
              />
              <span>Export HTML (Block)</span>
            </button>
          ) : (
            onExportBlock && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onExportBlock();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Icon
                  name="Download"
                  fallback="ArrowDown"
                  className="size-3.5 shrink-0"
                />
                <span>Export HTML (Block)</span>
              </button>
            )
          )}
          {copyableSource && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                void onCopyText(copyableSource.text).then((ok) => {
                  if (ok) {
                    onToastSuccess(
                      `Copied ${copyableSource.label.replace(/^Copy /, "")}`,
                    );
                  }
                });
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Icon name="Copy" className="size-3.5 shrink-0" />
              <span>{copyableSource.label}</span>
            </button>
          )}
          {onRemoveBlock && (
            <>
              <div className="my-1 h-px bg-border/60" />
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onRemoveBlock();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-destructive/80 transition-colors hover:bg-destructive/10 hover:text-destructive"
              >
                <Icon name="Trash2" className="size-3.5 shrink-0" />
                <span>Delete block</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
