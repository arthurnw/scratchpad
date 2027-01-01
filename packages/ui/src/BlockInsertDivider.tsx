import { useEffect, useState } from "react";
import { Icon } from "./primitives.tsx";
import {
  USER_CREATABLE_BLOCKS,
  type UserCreatableBlockType,
} from "./blockTemplates.ts";

export function DropIndicatorLine() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none my-1 h-0.5 w-full rounded-full bg-primary shadow-xs"
    />
  );
}

export function BlockInsertDivider({
  isOpen,
  onToggle,
  onClose,
  onInsert,
  tall = false,
}: {
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  onInsert: (type: UserCreatableBlockType) => void;
  tall?: boolean;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const primaryBlocks = USER_CREATABLE_BLOCKS.filter((t) => t.primary);
  const moreBlocks = USER_CREATABLE_BLOCKS.filter((t) => !t.primary);

  useEffect(() => {
    if (!isOpen) setMoreOpen(false);
  }, [isOpen]);

  if (isOpen) {
    return (
      <div className="flex items-center justify-center py-1">
        <div className="relative inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-card p-1 text-xs shadow-sm">
          {primaryBlocks.map((tpl) => (
            <button
              key={tpl.type}
              type="button"
              onClick={() => onInsert(tpl.type)}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
            >
              <Icon
                name={tpl.icon}
                fallback={tpl.iconFallback}
                className="size-3.5 text-muted-foreground"
              />
              <span>{tpl.label}</span>
            </button>
          ))}
          {moreBlocks.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                aria-expanded={moreOpen}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  moreOpen
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span>More</span>
                <Icon
                  name={moreOpen ? "ChevronUp" : "ChevronDown"}
                  className="size-3"
                />
              </button>
              {moreOpen && (
                <div className="absolute right-0 top-8 z-40 w-48 rounded-lg border border-border bg-card p-1 text-xs text-card-foreground shadow-lg">
                  {moreBlocks.map((tpl) => (
                    <button
                      key={tpl.type}
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        onInsert(tpl.type);
                      }}
                      className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted"
                    >
                      <Icon
                        name={tpl.icon}
                        fallback={tpl.iconFallback}
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0">
                        <span className="block font-medium text-foreground">
                          {tpl.label}
                        </span>
                        <span className="block text-[10px] text-muted-foreground">
                          {tpl.description}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            aria-label="Cancel insert"
            onClick={onClose}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Icon name="X" className="size-3" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`group/insert relative flex items-center justify-center ${
        tall ? "h-5" : "h-3"
      }`}
    >
      <div
        aria-hidden="true"
        className="h-px w-full bg-transparent transition-colors group-hover/insert:bg-primary/35"
      />
      <button
        type="button"
        onClick={onToggle}
        aria-label="Insert block here"
        title="Insert block here"
        className="sp-hover-action absolute inline-flex size-5 items-center justify-center rounded-full border border-border/80 bg-card text-muted-foreground opacity-75 shadow-2xs transition-all hover:border-primary/50 hover:text-foreground focus:opacity-100 sm:opacity-0 sm:group-hover/insert:opacity-100"
      >
        <Icon name="Plus" className="size-3" />
      </button>
    </div>
  );
}
