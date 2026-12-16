import { useEffect, useMemo, useRef, useState } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { copySvgAsPng } from "../copySvgPng.ts";
import { Button, Icon } from "../primitives.tsx";
import { ZoomPanLightbox } from "../ZoomPanLightbox.tsx";
import {
  getFlowchartDirection,
  setFlowchartDirection,
  shouldAutoReflowFlowchartToVertical,
} from "@arthurnw/scratchpad-core/mermaid";
import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";

type DiagramBlockData = Extract<ScratchpadBlock, { type: "diagram" }>;

export function DiagramBlock({
  block,
  themeId,
  themeVars,
  onAnnotateBlock,
}: {
  block: DiagramBlockData;
  themeId?: string;
  themeVars?: Record<string, string>;
  onAnnotateBlock?: () => void;
}) {
  const { renderers, onToastSuccess, onToastError } = useScratchpadAdapter();
  const Markdown = renderers.Markdown;
  const DiagramRenderer = renderers.Diagram;
  const [zoom, setZoom] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState<string | null>(null);
  const [orientationOverride, setOrientationOverride] = useState<
    "TD" | "LR" | null
  >(null);
  const diagramWrapRef = useRef<HTMLDivElement>(null);
  const detailEntries = block.details ? Object.entries(block.details) : [];

  useEffect(() => {
    setOrientationOverride(null);
  }, [block.mermaid]);

  const sourceDirection = useMemo(
    () => getFlowchartDirection(block.mermaid),
    [block.mermaid],
  );
  const isFlowchart = sourceDirection !== null;
  const sourceIsHorizontal =
    sourceDirection === "LR" || sourceDirection === "RL";
  const autoReflowed = useMemo(
    () => shouldAutoReflowFlowchartToVertical(block.mermaid),
    [block.mermaid],
  );

  const effectiveOrientation: "TD" | "LR" | null = !isFlowchart
    ? null
    : (orientationOverride ??
      (autoReflowed ? "TD" : sourceIsHorizontal ? "LR" : "TD"));

  const effectiveMermaid = useMemo(() => {
    if (!isFlowchart || !effectiveOrientation) return block.mermaid;
    if (
      (effectiveOrientation === "LR" && sourceIsHorizontal) ||
      (effectiveOrientation === "TD" && !sourceIsHorizontal)
    ) {
      return block.mermaid;
    }
    return setFlowchartDirection(block.mermaid, effectiveOrientation);
  }, [block.mermaid, effectiveOrientation, isFlowchart, sourceIsHorizontal]);

  const fenced = `\`\`\`mermaid\n${effectiveMermaid}\n\`\`\``;

  const orientationButtonTitle =
    effectiveOrientation === "TD"
      ? autoReflowed && orientationOverride === null
        ? "Auto-switched to vertical for readability — click for horizontal (LR)"
        : "Switch to horizontal layout (LR)"
      : "Switch to vertical layout (TD)";

  function toggleOrientation() {
    if (!effectiveOrientation) return;
    setOrientationOverride(effectiveOrientation === "TD" ? "LR" : "TD");
  }

  async function handleCopyPng() {
    const res = await copySvgAsPng(diagramWrapRef.current, `${block.id}.png`);
    if (res === "copied") onToastSuccess("Copied diagram PNG");
    else if (res === "downloaded") onToastSuccess("Downloaded diagram PNG");
    else onToastError("Could not capture diagram PNG");
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-end gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label="Zoom out"
          onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
        >
          <Icon name="Minus" className="size-3" />
        </Button>
        <span className="w-10 text-center font-mono text-[11px] tabular-nums text-muted-foreground">
          {Math.round(zoom * 100)}%
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label="Zoom in"
          onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
        >
          <Icon name="Plus" className="size-3" />
        </Button>
        {zoom !== 1 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-[11px]"
            onClick={() => setZoom(1)}
          >
            Reset
          </Button>
        )}
        {isFlowchart && effectiveOrientation && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
            aria-label={orientationButtonTitle}
            onClick={toggleOrientation}
          >
            {effectiveOrientation === "TD" ? "↕ TD" : "↔ LR"}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          onClick={handleCopyPng}
        >
          PNG
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label="Fullscreen diagram"
          onClick={() => setFullscreen(true)}
        >
          <Icon name="Maximize2" className="size-3" />
        </Button>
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

      <div
        ref={diagramWrapRef}
        data-scratchpad-diagram={block.id}
        data-no-sidebar-swipe
        data-no-secondary-panel-swipe
        onDoubleClick={() => setFullscreen(true)}
        className="overflow-auto rounded-lg border border-border/60 bg-card/60 p-4"
      >
        <div
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: "top left",
          }}
        >
          {DiagramRenderer ? (
            <DiagramRenderer
              blockId={block.id}
              source={effectiveMermaid}
              themeId={themeId}
              themeVars={themeVars}
            />
          ) : (
            <Markdown content={fenced} />
          )}
        </div>
      </div>

      {block.caption && (
        <p className="text-xs text-muted-foreground">{block.caption}</p>
      )}

      {detailEntries.length > 0 && (
        <div className="space-y-1.5 border-t border-border/40 pt-2">
          <div className="flex flex-wrap gap-1">
            {detailEntries.map(([nodeId]) => (
              <Button
                key={nodeId}
                type="button"
                variant={selectedDetail === nodeId ? "secondary" : "outline"}
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() =>
                  setSelectedDetail((cur) => (cur === nodeId ? null : nodeId))
                }
              >
                {nodeId}
              </Button>
            ))}
          </div>
          {selectedDetail && block.details?.[selectedDetail] && (
            <div className="rounded-md bg-muted/40 px-2.5 py-1.5 text-xs text-foreground">
              <span className="font-medium">{selectedDetail}: </span>
              {block.details[selectedDetail]}
            </div>
          )}
        </div>
      )}

      <ZoomPanLightbox
        open={fullscreen}
        onClose={() => setFullscreen(false)}
        title={block.title ?? "Diagram"}
        caption={block.caption}
        themeVars={themeVars}
        toolbarExtra={
          <>
            {isFlowchart && effectiveOrientation && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 font-mono text-xs text-muted-foreground hover:text-foreground"
                aria-label={orientationButtonTitle}
                onClick={toggleOrientation}
              >
                {effectiveOrientation === "TD" ? "↕ TD" : "↔ LR"}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={handleCopyPng}
            >
              PNG
            </Button>
          </>
        }
      >
        <div className="w-[92vw] max-w-[92vw] rounded-xl border border-border/60 bg-card p-6 shadow-lg">
          {DiagramRenderer ? (
            <DiagramRenderer
              blockId={`${block.id}_fullscreen`}
              source={effectiveMermaid}
              themeId={themeId}
              themeVars={themeVars}
            />
          ) : (
            <Markdown content={fenced} />
          )}
        </div>
      </ZoomPanLightbox>
    </div>
  );
}
