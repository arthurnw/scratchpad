import type { DragEvent } from "react";

export function attachTiltedDragGhost(
  e: DragEvent<HTMLElement>,
  sourceEl: HTMLElement = e.currentTarget,
  opts?: { angleDeg?: number; opacity?: number; pad?: number },
): void {
  const rect = sourceEl.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  const pad = opts?.pad ?? 28;
  const angle = opts?.angleDeg ?? 4;
  const opacity = opts?.opacity ?? 0.72;

  const wrapper = document.createElement("div");
  wrapper.style.position = "fixed";
  wrapper.style.top = "-9999px";
  wrapper.style.left = "-9999px";
  wrapper.style.padding = `${pad}px`;
  wrapper.style.pointerEvents = "none";

  let ghost: HTMLElement;
  if (sourceEl.tagName === "TR" || sourceEl.tagName === "TH") {
    const tbl = document.createElement("table");
    tbl.style.width = `${rect.width}px`;
    tbl.style.borderCollapse = "collapse";
    tbl.style.background = "var(--card)";
    tbl.style.color = "var(--foreground)";
    tbl.style.border = "1px solid var(--border)";
    tbl.style.borderRadius = "6px";
    tbl.style.overflow = "hidden";
    const section = document.createElement(
      sourceEl.tagName === "TH" ? "thead" : "tbody",
    );
    const cloned = sourceEl.cloneNode(true) as HTMLElement;
    if (sourceEl.tagName === "TH") {
      const tr = document.createElement("tr");
      tr.appendChild(cloned);
      section.appendChild(tr);
    } else {
      section.appendChild(cloned);
    }
    tbl.appendChild(section);
    ghost = tbl;
  } else {
    ghost = sourceEl.cloneNode(true) as HTMLElement;
    ghost.style.width = `${rect.width}px`;
    ghost.style.margin = "0";
  }

  ghost.style.transform = `rotate(${angle}deg)`;
  ghost.style.boxShadow = "none";
  ghost.style.opacity = String(opacity);
  wrapper.appendChild(ghost);

  const mountRoot =
    sourceEl.closest("[data-scratchpad-root]") ?? document.body;
  mountRoot.appendChild(wrapper);

  e.dataTransfer.setDragImage(
    wrapper,
    pad + Math.max(12, Math.min(rect.width - 12, e.clientX - rect.left)),
    pad + Math.max(10, Math.min(rect.height - 10, e.clientY - rect.top)),
  );
  requestAnimationFrame(() => wrapper.remove());
}
