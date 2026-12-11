import { useState } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button, Icon } from "../primitives.tsx";
import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";

type DiffBlockData = Extract<ScratchpadBlock, { type: "diff" }>;

export function DiffBlock({
  block,
  onAnnotateBlock,
}: {
  block: DiffBlockData;
  onAnnotateBlock?: () => void;
}) {
  const { renderers } = useScratchpadAdapter();
  const Diff = renderers.Diff;
  const [view, setView] = useState<"unified" | "split">(
    block.view ?? "unified",
  );

  return (
    <div>
      <div className="flex items-center justify-between gap-2 border-b border-border/40 bg-muted/20 px-3 py-1 text-[11px] text-muted-foreground">
        <span className="truncate font-mono">{block.path}</span>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant={view === "unified" ? "secondary" : "ghost"}
            size="sm"
            className="h-5 px-1.5 text-[10px]"
            onClick={() => setView("unified")}
          >
            Unified
          </Button>
          <Button
            type="button"
            variant={view === "split" ? "secondary" : "ghost"}
            size="sm"
            className="h-5 px-1.5 text-[10px]"
            onClick={() => setView("split")}
          >
            Split
          </Button>
          {onAnnotateBlock && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-5 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
              onClick={onAnnotateBlock}
            >
              <Icon name="MessageSquarePlus" className="size-3" />
              Note
            </Button>
          )}
        </div>
      </div>
      <div className="max-h-96 overflow-auto text-xs">
        <Diff patch={block.patch} path={block.path} view={view} />
      </div>
    </div>
  );
}
