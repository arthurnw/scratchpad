import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../primitives.tsx";
import { Icon } from "../primitives.tsx";
import type { AnnotationAnchor, ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";

type DecisionBlockData = Extract<ScratchpadBlock, { type: "decision" }>;

interface DecisionBlockProps {
  block: DecisionBlockData;
  onUpdate: (patch: {
    weights?: Record<string, number>;
    selectedOptionId?: string | null;
  }) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

export function DecisionBlock({
  block,
  onUpdate,
  onAnnotate,
}: DecisionBlockProps) {
  const annotationUi = useAnnotationUi();
  const [localWeights, setLocalWeights] = useState<Record<string, number>>(
    () => Object.fromEntries(block.criteria.map((c) => [c.id, c.weight])),
  );
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setLocalWeights(
      Object.fromEntries(block.criteria.map((c) => [c.id, c.weight])),
    );
  }, [block.criteria]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  function handleWeightChange(criterionId: string, weight: number) {
    setLocalWeights((prev) => {
      const next = { ...prev, [criterionId]: weight };
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        onUpdate({ weights: next });
      }, 150);
      return next;
    });
  }

  const criteriaWithLocal = useMemo(
    () =>
      block.criteria.map((c) => ({
        ...c,
        weight: localWeights[c.id] ?? c.weight,
      })),
    [block.criteria, localWeights],
  );

  const totalWeight = useMemo(
    () => criteriaWithLocal.reduce((sum, c) => sum + c.weight, 0) || 1,
    [criteriaWithLocal],
  );

  const ranked = useMemo(() => {
    return [...block.options]
      .map((opt) => {
        const weighted = criteriaWithLocal.reduce((sum, c) => {
          const score = opt.scores[c.id] ?? 0;
          return sum + score * c.weight;
        }, 0);
        return {
          option: opt,
          score: weighted / totalWeight,
        };
      })
      .sort((a, b) => b.score - a.score);
  }, [criteriaWithLocal, block.options, totalWeight]);

  return (
    <div className="space-y-3">
      {/* Criteria weight sliders */}
      <div className="space-y-1.5 rounded-md border border-border/60 bg-muted/20 p-2.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Criteria weights
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {criteriaWithLocal.map((c) => (
            <label
              key={c.id}
              className="flex items-center justify-between gap-2 text-xs"
            >
              <span className="truncate text-foreground">{c.label}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={c.weight}
                  onChange={(e) =>
                    handleWeightChange(c.id, Number(e.target.value))
                  }
                  className="h-1.5 w-20 accent-primary"
                />
                <span className="w-5 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                  {c.weight}
                </span>
              </div>
            </label>
          ))}
        </div>
      </div>

      {/* Ranked options */}
      <div className="space-y-2">
        {ranked.map(({ option, score }, idx) => {
          const isSelected = block.selectedOptionId === option.id;
          const optionAnchor: AnnotationAnchor = {
            kind: "item",
            itemId: option.id,
            label: option.name,
          };
          const { isHighlighted } = getAnchorState(
            annotationUi,
            block.id,
            optionAnchor,
          );
          return (
            <div
              key={option.id}
              data-scratchpad-anchor={anchorKey(optionAnchor)}
              className={`group rounded-md border p-2.5 transition-colors ${
                isHighlighted
                  ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                  : isSelected
                    ? "border-primary bg-primary/5"
                    : "border-border/60 bg-background/60"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                  onClick={() =>
                    onUpdate({
                      selectedOptionId: isSelected ? null : option.id,
                    })
                  }
                >
                  {isSelected ? (
                    <svg
                      viewBox="0 0 20 20"
                      fill="none"
                      className="mt-0.5 size-4 shrink-0 text-primary"
                      aria-hidden="true"
                    >
                      <circle cx="10" cy="10" r="8" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="1.6" />
                      <path d="M6.5 10.2 8.8 12.5 13.5 7.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <svg
                      viewBox="0 0 20 20"
                      fill="none"
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    >
                      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" />
                    </svg>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-foreground">
                        {option.name}
                      </span>
                      {idx === 0 && (
                        <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                          Top ranked
                        </span>
                      )}
                      {isSelected && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                          Selected
                        </span>
                      )}
                    </div>
                    {option.summary && (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {option.summary}
                      </p>
                    )}
                  </div>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <AnchorNotePin blockId={block.id} anchor={optionAnchor} />
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                    {score.toFixed(1)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="sp-hover-action size-6 text-muted-foreground opacity-70 transition-opacity hover:text-foreground focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                    aria-label="Note on this option"
                    onClick={() =>
                      onAnnotate({
                        kind: "item",
                        itemId: option.id,
                        label: option.name,
                      })
                    }
                  >
                    <Icon name="MessageSquarePlus" className="size-3" />
                  </Button>
                </div>
              </div>

              {(option.pros?.length || option.cons?.length) && (
                <div className="mt-2 grid gap-2 border-t border-border/40 pt-2 text-xs sm:grid-cols-2">
                  {option.pros && option.pros.length > 0 && (
                    <ul className="space-y-0.5 text-muted-foreground">
                      {option.pros.map((p, i) => (
                        <li key={i} className="flex items-start gap-1">
                          <span className="text-emerald-600 dark:text-emerald-400">
                            +
                          </span>
                          <span>{p}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {option.cons && option.cons.length > 0 && (
                    <ul className="space-y-0.5 text-muted-foreground">
                      {option.cons.map((c, i) => (
                        <li key={i} className="flex items-start gap-1">
                          <span className="text-destructive">−</span>
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
