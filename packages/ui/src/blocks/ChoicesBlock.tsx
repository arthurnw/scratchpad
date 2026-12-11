import { useEffect, useRef, useState } from "react";
import { Button, Icon, Input } from "../primitives.tsx";
import type {
  AnnotationAnchor,
  ChoiceOption,
  ChoiceQuestion,
  ScratchpadBlock,
  Tone,
} from "@arthurnw/scratchpad-core/schema";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";

type ChoicesBlockData = Extract<ScratchpadBlock, { type: "choices" }>;

interface ChoicesBlockProps {
  block: ChoicesBlockData;
  onUpdateChoice: (
    questionId: string,
    patch: { selectedIds?: string[]; otherText?: string | null },
  ) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

const OPTION_TONE_RING: Record<Tone, string> = {
  default: "",
  info: "border-sky-500/35",
  success: "border-emerald-500/35",
  warning: "border-amber-500/40",
  danger: "border-destructive/40",
};

function isQuestionAnswered(q: ChoiceQuestion): boolean {
  return q.selectedIds.length > 0 || Boolean(q.otherText?.trim());
}

export function ChoicesBlock({
  block,
  onUpdateChoice,
  onAnnotate,
}: ChoicesBlockProps) {
  const answeredCount = block.questions.filter(isQuestionAnswered).length;
  const totalCount = block.questions.length;
  const allAnswered = answeredCount === totalCount;

  return (
    <div className="space-y-3">
      {totalCount > 1 && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            {allAnswered
              ? `All ${totalCount} decisions picked`
              : `${answeredCount} of ${totalCount} picked`}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              allAnswered
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
            }`}
          >
            {allAnswered ? "Complete" : `${totalCount - answeredCount} open`}
          </span>
        </div>
      )}

      {block.questions.map((question) => (
        <ChoiceQuestionCard
          key={question.id}
          blockId={block.id}
          question={question}
          showStatusPill={totalCount > 1}
          onUpdate={(patch) => onUpdateChoice(question.id, patch)}
          onAnnotate={onAnnotate}
        />
      ))}
    </div>
  );
}

function ChoiceQuestionCard({
  blockId,
  question,
  showStatusPill,
  onUpdate,
  onAnnotate,
}: {
  blockId: string;
  question: ChoiceQuestion;
  showStatusPill: boolean;
  onUpdate: (patch: {
    selectedIds?: string[];
    otherText?: string | null;
  }) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}) {
  const annotationUi = useAnnotationUi();
  const answered = isQuestionAnswered(question);
  const hasOtherValue = Boolean(question.otherText?.trim());
  const [otherOpen, setOtherOpen] = useState(hasOtherValue);
  const [draftOther, setDraftOther] = useState(question.otherText ?? "");
  const otherInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraftOther(question.otherText ?? "");
    if (question.otherText?.trim()) {
      setOtherOpen(true);
    }
  }, [question.otherText]);

  const questionAnchor: AnnotationAnchor = {
    kind: "item",
    itemId: question.id,
    label: question.question,
  };
  const { hasNotes, isHighlighted } = getAnchorState(
    annotationUi,
    blockId,
    questionAnchor,
  );

  function handleOptionClick(opt: ChoiceOption) {
    const isSelected = question.selectedIds.includes(opt.id);
    if (question.multiSelect) {
      const next = isSelected
        ? question.selectedIds.filter((id) => id !== opt.id)
        : [...question.selectedIds, opt.id];
      onUpdate({ selectedIds: next });
    } else {
      if (isSelected) {
        onUpdate({ selectedIds: [] });
      } else {
        setOtherOpen(false);
        setDraftOther("");
        onUpdate({ selectedIds: [opt.id], otherText: null });
      }
    }
  }

  function handleOtherToggle() {
    if (otherOpen && !draftOther.trim()) {
      setOtherOpen(false);
      if (hasOtherValue) {
        onUpdate({ otherText: null });
      }
      return;
    }
    setOtherOpen(true);
    requestAnimationFrame(() => otherInputRef.current?.focus());
  }

  function commitOther(nextValue: string) {
    const trimmed = nextValue.trim();
    const current = (question.otherText ?? "").trim();
    if (trimmed === current) {
      if (!trimmed) setOtherOpen(false);
      return;
    }
    if (!trimmed) {
      setOtherOpen(false);
      onUpdate({ otherText: null });
      return;
    }
    onUpdate(
      question.multiSelect
        ? { otherText: trimmed }
        : { selectedIds: [], otherText: trimmed },
    );
  }

  const otherDirty = draftOther.trim() !== (question.otherText ?? "").trim();

  return (
    <div
      data-scratchpad-anchor={anchorKey(questionAnchor)}
      className={`group/q rounded-lg border p-3 transition-colors ${
        isHighlighted
          ? "border-primary bg-primary/10 ring-1 ring-primary/40"
          : hasNotes
            ? "border-primary/40 bg-primary/[0.03]"
            : answered
              ? "border-border/70 bg-background/70"
              : "border-border/80 bg-card/60"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-medium text-foreground">
              {question.question}
            </span>
            {question.tag && (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                {question.tag}
              </span>
            )}
            {question.multiSelect && (
              <span className="rounded bg-muted/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                Multi-select
              </span>
            )}
            {showStatusPill && (
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  answered
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                }`}
              >
                {answered ? "Picked" : "Needs pick"}
              </span>
            )}
          </div>
          {question.detail && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {question.detail}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <AnchorNotePin blockId={blockId} anchor={questionAnchor} />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/q:opacity-100"
            aria-label={`Note on ${question.question}`}
            onClick={() => onAnnotate(questionAnchor)}
          >
            <Icon name="MessageSquarePlus" className="size-3" />
          </Button>
        </div>
      </div>

      <div
        className="mt-2.5 space-y-1.5"
        role={question.multiSelect ? "group" : "radiogroup"}
        aria-label={question.question}
      >
        {question.options.map((opt) => {
          const isSelected = question.selectedIds.includes(opt.id);
          const toneRing =
            !isSelected && opt.tone ? OPTION_TONE_RING[opt.tone] : "";
          return (
            <button
              key={opt.id}
              type="button"
              role={question.multiSelect ? "checkbox" : "radio"}
              aria-checked={isSelected}
              onClick={() => handleOptionClick(opt)}
              className={`flex w-full cursor-pointer items-start gap-2.5 rounded-md border px-2.5 py-2 text-left transition-colors ${
                isSelected
                  ? "border-primary bg-primary/[0.08] text-foreground"
                  : `border-border/60 bg-background/60 text-foreground hover:border-border hover:bg-muted/40 ${toneRing}`
              }`}
            >
              <SelectionIndicator
                multi={Boolean(question.multiSelect)}
                selected={isSelected}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium text-foreground">
                    {opt.label}
                  </span>
                  {opt.recommended && (
                    <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                      Recommended
                    </span>
                  )}
                </div>
                {opt.description && (
                  <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                    {opt.description}
                  </p>
                )}
              </div>
            </button>
          );
        })}

        {question.allowOther !== false && (
          <div
            className={`rounded-md border px-2.5 py-2 transition-colors ${
              hasOtherValue
                ? "border-primary bg-primary/[0.08]"
                : otherOpen
                  ? "border-border bg-background"
                  : "border-border/60 bg-background/60 hover:border-border hover:bg-muted/40"
            }`}
          >
            <button
              type="button"
              role={question.multiSelect ? "checkbox" : "radio"}
              aria-checked={hasOtherValue}
              onClick={handleOtherToggle}
              className="flex w-full cursor-pointer items-center gap-2.5 text-left"
            >
              <SelectionIndicator
                multi={Boolean(question.multiSelect)}
                selected={hasOtherValue}
              />
              <span className="text-xs font-medium text-muted-foreground">
                Other
              </span>
            </button>
            {(otherOpen || hasOtherValue) && (
              <div className="mt-2 flex items-center gap-1.5 pl-6">
                <Input
                  ref={otherInputRef}
                  type="text"
                  value={draftOther}
                  placeholder="Type a custom answer…"
                  onChange={(e) => setDraftOther(e.target.value)}
                  onBlur={() => commitOther(draftOther)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitOther(draftOther);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setDraftOther(question.otherText ?? "");
                      if (!hasOtherValue) setOtherOpen(false);
                    }
                  }}
                  className="h-7 flex-1 text-xs"
                />
                {otherDirty && (
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 px-2 text-[11px]"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => commitOther(draftOther)}
                  >
                    Save
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function SelectionIndicator({
  multi,
  selected,
}: {
  multi: boolean;
  selected: boolean;
}) {
  if (multi) {
    return selected ? (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        className="mt-0.5 size-4 shrink-0 text-primary"
        aria-hidden="true"
      >
        <rect
          x="2.5"
          y="2.5"
          width="15"
          height="15"
          rx="3.5"
          fill="currentColor"
          fillOpacity="0.15"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <path
          d="M6.2 10.2 8.8 12.8 13.8 7.5"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ) : (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      >
        <rect
          x="2.5"
          y="2.5"
          width="15"
          height="15"
          rx="3.5"
          stroke="currentColor"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  return selected ? (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      className="mt-0.5 size-4 shrink-0 text-primary"
      aria-hidden="true"
    >
      <circle
        cx="10"
        cy="10"
        r="8"
        fill="currentColor"
        fillOpacity="0.15"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M6.5 10.2 8.8 12.5 13.5 7.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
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
  );
}
