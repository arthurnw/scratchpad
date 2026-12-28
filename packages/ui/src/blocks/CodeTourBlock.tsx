import { useState } from "react";
import { useScratchpadAdapter } from "../adapter.tsx";
import { Button } from "../primitives.tsx";
import type {
  AnnotationAnchor,
  CodeTourFile,
  ScratchpadBlock,
} from "@arthurnw/scratchpad-core/schema";
import { CodeBlock } from "./CodeBlock.tsx";
import { DiffBlock } from "./DiffBlock.tsx";

type CodeTourBlockData = Extract<ScratchpadBlock, { type: "code_tour" }>;

function resolveStepFiles(
  step: CodeTourBlockData["steps"][number],
): CodeTourFile[] {
  if (step.files && step.files.length > 0) return step.files;
  if (step.path) {
    return [
      {
        path: step.path,
        from: step.from,
        to: step.to,
        content: step.content,
        patch: step.patch,
      },
    ];
  }
  return [];
}

function shortFileName(p: string): string {
  const parts = p.split("/");
  return parts[parts.length - 1] || p;
}

export function CodeTourBlock({
  threadId,
  block,
  themeMode = "inherit",
  onAnnotate,
}: {
  threadId: string;
  block: CodeTourBlockData;
  themeMode?: "light" | "dark" | "inherit";
  onAnnotate: (anchor: AnnotationAnchor) => void;
}) {
  const { renderers } = useScratchpadAdapter();
  const Markdown = renderers.Markdown;
  const [stepIdx, setStepIdx] = useState(0);
  const [fileIdx, setFileIdx] = useState(0);
  const [showAllFiles, setShowAllFiles] = useState(false);

  const clamped = Math.max(0, Math.min(block.steps.length - 1, stepIdx));
  const step = block.steps[clamped];
  if (!step) return null;

  const files = resolveStepFiles(step);
  const clampedFile = Math.max(0, Math.min(files.length - 1, fileIdx));

  function goToStep(next: number) {
    setStepIdx(next);
    setFileIdx(0);
  }

  function renderTourFile(file: CodeTourFile, idx: number) {
    if (file.patch) {
      return (
        <div key={`${step.id}-${file.path}-${idx}`}>
          <DiffBlock
            block={{
              id: `${block.id}:${step.id}:${idx}`,
              type: "diff",
              path: file.path,
              patch: file.patch,
              view: file.view,
            }}
          />
        </div>
      );
    }
    return (
      <div key={`${step.id}-${file.path}-${idx}`}>
        <CodeBlock
          threadId={threadId}
          themeMode={themeMode}
          block={{
            id: `${block.id}:${step.id}:${idx}`,
            type: "code",
            path: file.path,
            from: file.from,
            to: file.to,
            content: file.content,
          }}
          onAnnotate={onAnnotate}
        />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border/70 bg-card shadow-2xs">
      {/* Stage selector bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/25 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          {block.steps.map((s, idx) => {
            const count = resolveStepFiles(s).length;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => goToStep(idx)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition-colors ${
                  idx === clamped
                    ? "bg-primary/15 font-medium text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span>
                  {idx + 1}. {s.title}
                </span>
                {count > 1 && (
                  <span className="rounded bg-background/70 px-1 font-mono text-[9px] text-muted-foreground">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            disabled={clamped === 0}
            onClick={() => goToStep(Math.max(0, clamped - 1))}
          >
            ‹ Prev
          </Button>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {clamped + 1}/{block.steps.length}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            disabled={clamped === block.steps.length - 1}
            onClick={() =>
              goToStep(Math.min(block.steps.length - 1, clamped + 1))
            }
          >
            Next ›
          </Button>
        </div>
      </div>

      {/* Stage narrative */}
      <div className="border-b border-border/50 bg-background/60 px-3.5 py-2.5 text-xs">
        <Markdown content={step.note} />
      </div>

      {/* Multi-file tab bar when a stage covers multiple files */}
      {files.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/15 px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {files.map((f, idx) => (
              <button
                key={`${f.path}-${idx}`}
                type="button"
                onClick={() => {
                  setShowAllFiles(false);
                  setFileIdx(idx);
                }}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] transition-colors ${
                  !showAllFiles && idx === clampedFile
                    ? "bg-primary/15 font-medium text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span>{f.label ?? shortFileName(f.path)}</span>
                {f.patch && (
                  <span className="rounded bg-amber-500/15 px-1 text-[9px] text-amber-700 dark:text-amber-400">
                    diff
                  </span>
                )}
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant={showAllFiles ? "secondary" : "ghost"}
            size="sm"
            className="h-5 px-2 text-[10px]"
            onClick={() => setShowAllFiles((v) => !v)}
          >
            {showAllFiles ? "Tabbed view" : `Show all (${files.length})`}
          </Button>
        </div>
      )}

      {/* Stage code / diff content */}
      {files.length > 0 && (
        <div className="divide-y divide-border/60">
          {showAllFiles
            ? files.map((f, idx) => renderTourFile(f, idx))
            : renderTourFile(files[clampedFile], clampedFile)}
        </div>
      )}
    </div>
  );
}
