import type { SelectedLineRange } from "@pierre/diffs";
import { File as PierreFile } from "@pierre/diffs/react";
import { useEffect, useMemo, useState } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button, Icon } from "../primitives.tsx";
import type { AnnotationAnchor, ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";

type CodeBlockData = Extract<ScratchpadBlock, { type: "code" }>;

interface CodeBlockProps {
  threadId: string;
  block: CodeBlockData;
  themeMode?: "light" | "dark" | "inherit";
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

export function CodeBlock({
  threadId,
  block,
  themeMode = "inherit",
  onAnnotate,
}: CodeBlockProps) {
  const { transport, renderers, onCopyText, onToastSuccess } =
    useScratchpadAdapter();
  const codeTheme = renderers.codeTheme;

  const [loaded, setLoaded] = useState<{
    content: string;
    path: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedRange, setSelectedRange] = useState<SelectedLineRange | null>(
    null,
  );

  const needsLoad = block.content === undefined && Boolean(block.path);

  useEffect(() => {
    if (!needsLoad || !block.path) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    transport
      .loadSnippet(threadId, block.path, block.from, block.to)
      .then((res) => {
        if (!cancelled) setLoaded({ content: res.content, path: res.path });
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load file");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [needsLoad, block.path, block.from, block.to, threadId, transport]);

  const content = block.content ?? loaded?.content ?? "";
  const virtualPath =
    block.path ??
    (block.language ? `snippet.${block.language}` : "snippet.txt");
  const baseLine = block.from ?? 1;
  const lineCount = content ? content.split(/\r?\n/).length : 1;

  const fileObj = useMemo(
    () => ({
      name: virtualPath,
      contents: content,
    }),
    [virtualPath, content],
  );

  const effectiveMode =
    themeMode === "inherit" ? codeTheme.mode : themeMode;

  const options = useMemo(
    () => ({
      theme: (effectiveMode === "light" ? "github-light" : codeTheme.name) as never,
      themeType: effectiveMode,
      overflow: "scroll" as const,
      disableFileHeader: true,
      enableLineSelection: true,
      onLineSelectionEnd: (range: SelectedLineRange | null) => {
        setSelectedRange(range);
      },
    }),
    [codeTheme.name, effectiveMode],
  );

  // Convert Pierre's 1-based snippet line numbers to real file line numbers
  const realStart = selectedRange
    ? baseLine + Math.min(selectedRange.start, selectedRange.end) - 1
    : null;
  const realEnd = selectedRange
    ? baseLine + Math.max(selectedRange.start, selectedRange.end) - 1
    : null;

  if (loading) {
    return (
      <div className="px-3 py-4 text-xs text-muted-foreground">
        Loading {block.path}…
      </div>
    );
  }

  if (error) {
    return <div className="px-3 py-3 text-xs text-destructive">{error}</div>;
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-2 border-b border-border/40 bg-muted/20 px-3 py-1 text-[11px] text-muted-foreground">
        <span className="truncate font-mono">
          {block.path ?? block.language ?? "code"}
          {block.from !== undefined &&
            `:${block.from}${block.to !== undefined ? `–${block.to}` : ""}`}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {realStart !== null && realEnd !== null ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-5 gap-1 px-2 text-[10px]"
                onClick={() => {
                  onAnnotate({
                    kind: "lines",
                    start: realStart,
                    end: realEnd,
                  });
                  setSelectedRange(null);
                }}
              >
                <Icon name="MessageSquarePlus" className="size-3" />
                {realStart === realEnd
                  ? `Note L${realStart}`
                  : `Note L${realStart}–L${realEnd}`}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-5 px-1 text-[10px]"
                onClick={() => setSelectedRange(null)}
              >
                Clear
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-5 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
              onClick={() =>
                onAnnotate({
                  kind: "lines",
                  start: baseLine,
                  end: block.to ?? baseLine + lineCount - 1,
                })
              }
            >
              <Icon name="MessageSquarePlus" className="size-3" />
              Note
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-5"
            aria-label="Copy code"
            onClick={async () => {
              const ok = await onCopyText(content);
              if (ok) onToastSuccess("Copied code");
            }}
          >
            <Icon name="Copy" className="size-3" />
          </Button>
        </div>
      </div>

      <div className="max-h-96 overflow-auto text-xs">
        <PierreFile
          file={fileObj}
          selectedLines={selectedRange}
          options={options}
        />
      </div>
    </div>
  );
}
