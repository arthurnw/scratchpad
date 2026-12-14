export type FormatTargetKind = "none" | "contenteditable" | "markdown";

export type WysiwygFormatKind =
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "code"
  | "highlight";

export interface ActiveFormatState {
  target: FormatTargetKind;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  highlight: boolean;
}

export const EMPTY_FORMATS: ActiveFormatState = {
  target: "none",
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  code: false,
  highlight: false,
};

export function getActiveFormatTarget(): FormatTargetKind {
  const active = document.activeElement;
  if (
    active instanceof HTMLTextAreaElement &&
    active.dataset.scratchpadMarkdownEditor === "true"
  ) {
    return "markdown";
  }
  if (active instanceof HTMLElement && active.closest("[contenteditable='true']")) {
    return "contenteditable";
  }
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    const anchor = sel.anchorNode;
    const el =
      anchor?.nodeType === Node.ELEMENT_NODE
        ? (anchor as Element)
        : anchor?.parentElement ?? null;
    if (el?.closest("[contenteditable='true']")) {
      return "contenteditable";
    }
  }
  return "none";
}

export function isFormatSupported(
  target: FormatTargetKind,
  kind: WysiwygFormatKind,
): boolean {
  if (target === "contenteditable") return true;
  if (target === "markdown") {
    return (
      kind === "bold" ||
      kind === "italic" ||
      kind === "strike" ||
      kind === "code"
    );
  }
  return false;
}

const MARKDOWN_MARKERS: Partial<Record<WysiwygFormatKind, string>> = {
  bold: "**",
  italic: "*",
  strike: "~~",
  code: "`",
};

function isWrappedInMarkdown(
  value: string,
  start: number,
  end: number,
  marker: string,
): boolean {
  const len = marker.length;
  const selected = value.slice(start, end);
  if (
    selected.length >= len * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    return true;
  }
  if (
    start >= len &&
    end + len <= value.length &&
    value.slice(start - len, start) === marker &&
    value.slice(end, end + len) === marker
  ) {
    return true;
  }
  return false;
}

export function readActiveFormats(): ActiveFormatState {
  const target = getActiveFormatTarget();
  if (target === "none") return EMPTY_FORMATS;

  if (target === "markdown") {
    const el = document.activeElement as HTMLTextAreaElement;
    const value = el.value;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    return {
      target: "markdown",
      bold: isWrappedInMarkdown(value, start, end, "**"),
      italic:
        !isWrappedInMarkdown(value, start, end, "**") &&
        isWrappedInMarkdown(value, start, end, "*"),
      underline: false,
      strike: isWrappedInMarkdown(value, start, end, "~~"),
      code: isWrappedInMarkdown(value, start, end, "`"),
      highlight: false,
    };
  }

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) {
    return { ...EMPTY_FORMATS, target: "contenteditable" };
  }
  const anchor = sel.anchorNode;
  const el =
    anchor?.nodeType === Node.ELEMENT_NODE
      ? (anchor as Element)
      : anchor?.parentElement ?? null;
  if (!el?.closest("[contenteditable='true']")) {
    return { ...EMPTY_FORMATS, target: "contenteditable" };
  }

  const safeState = (cmd: string) => {
    try {
      return document.queryCommandState(cmd);
    } catch {
      return false;
    }
  };
  return {
    target: "contenteditable",
    bold: safeState("bold"),
    italic: safeState("italic"),
    underline: safeState("underline"),
    strike: safeState("strikeThrough"),
    code: Boolean(el.closest("code")),
    highlight: Boolean(el.closest("mark")),
  };
}

function applyMarkdownFormat(el: HTMLTextAreaElement, kind: WysiwygFormatKind) {
  const marker = MARKDOWN_MARKERS[kind];
  if (!marker) return;

  const value = el.value;
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? start;
  const len = marker.length;
  const selected = value.slice(start, end);

  let nextValue: string;
  let nextStart: number;
  let nextEnd: number;

  if (
    start >= len &&
    end + len <= value.length &&
    value.slice(start - len, start) === marker &&
    value.slice(end, end + len) === marker
  ) {
    nextValue =
      value.slice(0, start - len) + selected + value.slice(end + len);
    nextStart = start - len;
    nextEnd = end - len;
  } else if (
    selected.length >= len * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    const inner = selected.slice(len, selected.length - len);
    nextValue = value.slice(0, start) + inner + value.slice(end);
    nextStart = start;
    nextEnd = start + inner.length;
  } else {
    nextValue =
      value.slice(0, start) + marker + selected + marker + value.slice(end);
    nextStart = start + len;
    nextEnd = end + len;
  }

  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.focus();
  el.setSelectionRange(nextStart, nextEnd);
}

export function applyWysiwygFormat(
  kind: WysiwygFormatKind | "clear",
) {
  const target = getActiveFormatTarget();
  if (target === "none") return;

  if (target === "markdown") {
    if (kind === "clear") return;
    if (document.activeElement instanceof HTMLTextAreaElement) {
      applyMarkdownFormat(document.activeElement, kind);
    }
    return;
  }

  if (kind === "bold") {
    document.execCommand("bold");
    return;
  }
  if (kind === "italic") {
    document.execCommand("italic");
    return;
  }
  if (kind === "underline") {
    document.execCommand("underline");
    return;
  }
  if (kind === "strike") {
    document.execCommand("strikeThrough");
    return;
  }
  if (kind === "clear") {
    document.execCommand("removeFormat");
    return;
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
  const tag = kind === "code" ? "code" : "mark";
  const range = sel.getRangeAt(0);
  const existing = (
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement
  )?.closest(tag);
  if (existing && existing.parentNode) {
    const parent = existing.parentNode;
    while (existing.firstChild) {
      parent.insertBefore(existing.firstChild, existing);
    }
    parent.removeChild(existing);
    return;
  }
  const wrapper = document.createElement(tag);
  try {
    range.surroundContents(wrapper);
  } catch {
    const frag = range.extractContents();
    wrapper.appendChild(frag);
    range.insertNode(wrapper);
  }
}
