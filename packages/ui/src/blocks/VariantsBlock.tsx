import { useState } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button, Icon } from "../primitives.tsx";
import type { AnnotationAnchor, ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";
import { HtmlBlock } from "./HtmlBlock.tsx";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";

type VariantsBlockData = Extract<ScratchpadBlock, { type: "variants" }>;

export function VariantsBlock({
  block,
  themeVars,
  onSelectVariant,
  onAnnotate,
}: {
  block: VariantsBlockData;
  themeVars?: Record<string, string>;
  onSelectVariant: (selectedId: string | null) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}) {
  const annotationUi = useAnnotationUi();
  const { renderers } = useScratchpadAdapter();
  const Markdown = renderers.Markdown;
  const [viewingId, setViewingId] = useState<string>(
    block.selectedId ?? block.options[0]?.id ?? "",
  );
  const current =
    block.options.find((o) => o.id === viewingId) ?? block.options[0];
  if (!current) return null;

  const isSelected = block.selectedId === current.id;

  return (
    <div className="overflow-hidden rounded-lg border border-border/70 bg-card shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/25 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          {block.options.map((opt) => {
            const viewing = opt.id === current.id;
            const picked = opt.id === block.selectedId;
            const optAnchor: AnnotationAnchor = {
              kind: "item",
              itemId: opt.id,
              label: opt.label,
            };
            const { hasNotes, isHighlighted } = getAnchorState(
              annotationUi,
              block.id,
              optAnchor,
            );
            return (
              <div
                key={opt.id}
                data-scratchpad-anchor={anchorKey(optAnchor)}
                className={`inline-flex items-center gap-1 rounded-md transition-colors ${
                  isHighlighted ? "ring-1 ring-primary/50" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => setViewingId(opt.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors ${
                    viewing
                      ? "bg-primary/15 font-medium text-primary"
                      : hasNotes
                        ? "bg-primary/[0.06] text-foreground hover:bg-primary/10"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <span>{opt.label}</span>
                  {picked && <Icon name="Check" className="size-3" />}
                </button>
                <AnchorNotePin blockId={block.id} anchor={optAnchor} />
              </div>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant={isSelected ? "secondary" : "default"}
            size="sm"
            className="h-6 gap-1 px-2.5 text-[11px]"
            onClick={() => onSelectVariant(isSelected ? null : current.id)}
          >
            {isSelected ? "Selected ✓" : `Pick ${current.label}`}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 text-muted-foreground hover:text-foreground"
            aria-label={`Note on ${current.label}`}
            onClick={() =>
              onAnnotate({
                kind: "item",
                itemId: current.id,
                label: current.label,
              })
            }
          >
            <Icon name="MessageSquarePlus" className="size-3" />
          </Button>
        </div>
      </div>

      <div className="p-3.5 space-y-2.5">
        {current.detail && (
          <p className="text-xs text-muted-foreground">{current.detail}</p>
        )}

        {current.swatches && current.swatches.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {current.swatches.map((hex, idx) => (
              <div
                key={idx}
                className="flex items-center gap-1.5 rounded-md border border-border/60 bg-background px-2 py-1 text-[11px]"
              >
                <span
                  className="inline-block size-3.5 rounded-sm border border-border/40"
                  style={{ backgroundColor: hex }}
                />
                <span className="font-mono text-muted-foreground">{hex}</span>
              </div>
            ))}
          </div>
        )}

        {current.markdown && (
          <div className="text-sm">
            <Markdown content={current.markdown} />
          </div>
        )}

        {current.html && (
          <div className="overflow-hidden rounded-md border border-border/60">
            <HtmlBlock
              block={{
                id: `${block.id}:${current.id}`,
                type: "html",
                html: current.html,
                height: 160,
              }}
              themeVars={themeVars}
              onUpdateState={() => undefined}
              onProposeToChat={() => undefined}
            />
          </div>
        )}
      </div>
    </div>
  );
}
