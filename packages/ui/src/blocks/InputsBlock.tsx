import { useEffect, useRef, useState } from "react";
import { Button } from "../primitives.tsx";
import { Icon } from "../primitives.tsx";
import { Input } from "../primitives.tsx";
import type {
  AnnotationAnchor,
  InputField,
  InputValue,
  ScratchpadBlock,
} from "@arthurnw/scratchpad-core/schema";
import {
  AnchorNotePin,
  anchorKey,
  getAnchorState,
  useAnnotationUi,
} from "../AnchorNotePin.tsx";

type InputsBlockData = Extract<ScratchpadBlock, { type: "inputs" }>;

interface InputsBlockProps {
  block: InputsBlockData;
  onUpdateValues: (patch: Record<string, InputValue>) => void;
  onAnnotate: (anchor: AnnotationAnchor) => void;
}

function initialValues(block: InputsBlockData): Record<string, InputValue> {
  const out: Record<string, InputValue> = {};
  for (const field of block.fields) {
    const existing = block.values?.[field.id];
    if (existing !== undefined) {
      out[field.id] = existing;
    } else if (field.defaultValue !== undefined) {
      out[field.id] = field.defaultValue;
    } else if (field.type === "toggle") {
      out[field.id] = false;
    } else if (field.type === "slider") {
      out[field.id] = field.min;
    } else if (field.type === "select" || field.type === "radio") {
      out[field.id] = field.options[0]?.value ?? "";
    } else if (field.type === "number") {
      out[field.id] = field.min ?? 0;
    } else {
      out[field.id] = "";
    }
  }
  return out;
}

export function InputsBlock({
  block,
  onUpdateValues,
  onAnnotate,
}: InputsBlockProps) {
  const annotationUi = useAnnotationUi();
  const [localValues, setLocalValues] = useState<Record<string, InputValue>>(
    () => initialValues(block),
  );
  const debounceTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  useEffect(() => {
    setLocalValues(initialValues(block));
  }, [block]);

  useEffect(() => {
    return () => {
      for (const timer of debounceTimers.current.values()) {
        clearTimeout(timer);
      }
    };
  }, []);

  function commitValue(fieldId: string, value: InputValue, debounceMs = 0) {
    setLocalValues((prev) => ({ ...prev, [fieldId]: value }));
    const existing = debounceTimers.current.get(fieldId);
    if (existing) clearTimeout(existing);

    if (debounceMs > 0) {
      const t = setTimeout(() => {
        debounceTimers.current.delete(fieldId);
        onUpdateValues({ [fieldId]: value });
      }, debounceMs);
      debounceTimers.current.set(fieldId, t);
    } else {
      onUpdateValues({ [fieldId]: value });
    }
  }

  return (
    <div className="space-y-3">
      {block.fields.map((field) => {
        const val = localValues[field.id];
        const fieldAnchor: AnnotationAnchor = {
          kind: "item",
          itemId: field.id,
          label: field.label,
        };
        const { hasNotes, isHighlighted } = getAnchorState(
          annotationUi,
          block.id,
          fieldAnchor,
        );
        return (
          <div
            key={field.id}
            data-scratchpad-anchor={anchorKey(fieldAnchor)}
            className={`group/field rounded-md border p-2.5 transition-colors ${
              isHighlighted
                ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                : hasNotes
                  ? "border-primary/40 bg-primary/[0.03]"
                  : "border-border/60 bg-background/60"
            }`}
          >
            <div className="mb-1 flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-foreground">
                  {field.label}
                </div>
                {field.detail && (
                  <p className="text-[11px] text-muted-foreground">
                    {field.detail}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <AnchorNotePin blockId={block.id} anchor={fieldAnchor} />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="sp-hover-action size-5 shrink-0 text-muted-foreground opacity-70 transition-opacity hover:text-foreground focus-visible:opacity-100 sm:opacity-0 sm:group-hover/field:opacity-100"
                  aria-label={`Note on ${field.label}`}
                  onClick={() => onAnnotate(fieldAnchor)}
                >
                  <Icon name="MessageSquarePlus" className="size-3" />
                </Button>
              </div>
            </div>

            {renderControl(field, val, (next, debounceMs) =>
              commitValue(field.id, next, debounceMs),
            )}
          </div>
        );
      })}
    </div>
  );
}

function renderControl(
  field: InputField,
  val: InputValue | undefined,
  onChange: (next: InputValue, debounceMs?: number) => void,
) {
  switch (field.type) {
    case "slider": {
      const num = typeof val === "number" ? val : field.min;
      return (
        <div className="mt-1.5 flex items-center gap-3">
          <input
            type="range"
            min={field.min}
            max={field.max}
            step={field.step ?? 1}
            value={num}
            onChange={(e) => onChange(Number(e.target.value), 150)}
            className="h-1.5 flex-1 accent-primary"
          />
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
            {num}
            {field.unit ? ` ${field.unit}` : ""}
          </span>
        </div>
      );
    }

    case "toggle": {
      const checked = Boolean(val);
      return (
        <div className="mt-1.5 flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={checked}
            onClick={() => onChange(!checked)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              checked ? "bg-primary" : "bg-input"
            }`}
          >
            <span
              className={`pointer-events-none block size-4 rounded-full bg-background shadow-sm transition-transform ${
                checked ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
          <span className="text-xs text-muted-foreground">
            {checked ? "On" : "Off"}
          </span>
        </div>
      );
    }

    case "select": {
      const str = typeof val === "string" ? val : field.options[0]?.value ?? "";
      return (
        <select
          value={str}
          onChange={(e) => onChange(e.target.value)}
          className="mt-1.5 h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
          {field.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      );
    }

    case "radio": {
      const str = typeof val === "string" ? val : "";
      return (
        <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
          {field.options.map((opt) => {
            const active = str === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onChange(opt.value)}
                className={`rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${
                  active
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border/60 bg-card/50 text-muted-foreground hover:border-border hover:text-foreground"
                }`}
              >
                <div className="flex items-center gap-1.5 font-medium">
                  <span
                    className={`inline-block size-2.5 rounded-full border ${
                      active
                        ? "border-primary bg-primary"
                        : "border-muted-foreground/50"
                    }`}
                  />
                  <span>{opt.label}</span>
                </div>
                {opt.detail && (
                  <p className="mt-0.5 pl-4 text-[11px] text-muted-foreground">
                    {opt.detail}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      );
    }

    case "number": {
      const num = typeof val === "number" ? val : field.min ?? 0;
      return (
        <div className="mt-1.5 flex items-center gap-2">
          <Input
            type="number"
            min={field.min}
            max={field.max}
            step={field.step ?? 1}
            value={num}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (Number.isFinite(parsed)) onChange(parsed, 200);
            }}
            className="h-8 w-32 font-mono text-xs"
          />
          {field.unit && (
            <span className="text-xs text-muted-foreground">{field.unit}</span>
          )}
        </div>
      );
    }

    case "text": {
      const str = typeof val === "string" ? val : "";
      if (field.multiline) {
        return (
          <textarea
            rows={3}
            value={str}
            placeholder={field.placeholder}
            onChange={(e) => onChange(e.target.value, 350)}
            className="mt-1.5 w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
        );
      }
      return (
        <Input
          type="text"
          value={str}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value, 350)}
          className="mt-1.5 h-8 text-xs"
        />
      );
    }
  }
}
