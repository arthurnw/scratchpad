export interface ActiveFormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  highlight: boolean;
}

export const EMPTY_FORMATS: ActiveFormatState = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  code: false,
  highlight: false,
};

export function readActiveFormats(): ActiveFormatState {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return EMPTY_FORMATS;
  const anchor = sel.anchorNode;
  const el =
    anchor?.nodeType === Node.ELEMENT_NODE
      ? (anchor as Element)
      : anchor?.parentElement ?? null;
  if (!el?.closest("[contenteditable='true']")) return EMPTY_FORMATS;

  const safeState = (cmd: string) => {
    try {
      return document.queryCommandState(cmd);
    } catch {
      return false;
    }
  };
  return {
    bold: safeState("bold"),
    italic: safeState("italic"),
    underline: safeState("underline"),
    strike: safeState("strikeThrough"),
    code: Boolean(el.closest("code")),
    highlight: Boolean(el.closest("mark")),
  };
}

export function applyWysiwygFormat(
  kind: "bold" | "italic" | "underline" | "strike" | "code" | "highlight" | "clear",
) {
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
