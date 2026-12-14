import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";

export type CanvasBand =
  | { kind: "full"; block: ScratchpadBlock; startIdx: number }
  | {
      kind: "half";
      blocks: ScratchpadBlock[];
      left: ScratchpadBlock[];
      right: ScratchpadBlock[];
      startIdx: number;
      endIdx: number;
    };

export type CanvasDropSlot =
  | {
      kind: "band";
      bandBoundary: number;
      insertBeforeBlockId: string | null;
    }
  | {
      kind: "column";
      bandIdx: number;
      column: "left" | "right";
      colSlotIdx: number;
      insertBeforeBlockId: string | null;
      isEmptyColumn: boolean;
    };

export function groupBlocksIntoBands(blocks: ScratchpadBlock[]): CanvasBand[] {
  const bands: CanvasBand[] = [];
  let i = 0;
  while (i < blocks.length) {
    if (blocks[i].width !== "half") {
      bands.push({ kind: "full", block: blocks[i], startIdx: i });
      i += 1;
    } else {
      const startIdx = i;
      const run: ScratchpadBlock[] = [];
      while (i < blocks.length && blocks[i].width === "half") {
        run.push(blocks[i]);
        i += 1;
      }
      const left: ScratchpadBlock[] = [];
      const right: ScratchpadBlock[] = [];
      for (const item of run) {
        if (item.column === "right") {
          right.push(item);
        } else {
          left.push(item);
        }
      }
      bands.push({
        kind: "half",
        blocks: run,
        left,
        right,
        startIdx,
        endIdx: i - 1,
      });
    }
  }
  return bands;
}

export function computeCanvasDropSlot(opts: {
  container: HTMLElement;
  visibleBlocks: ScratchpadBlock[];
  canvasBands: CanvasBand[];
  draggingBlockId: string;
  draggingBlock: ScratchpadBlock;
  clientX: number;
  clientY: number;
}): CanvasDropSlot | null {
  const {
    container,
    visibleBlocks,
    canvasBands,
    draggingBlockId,
    draggingBlock,
    clientX,
    clientY,
  } = opts;
  const bandEls = Array.from(
    container.querySelectorAll<HTMLElement>("[data-scratchpad-band]"),
  );
  if (bandEls.length === 0) return null;

  if (draggingBlock.width === "half") {
    for (let bandIdx = 0; bandIdx < canvasBands.length; bandIdx += 1) {
      const band = canvasBands[bandIdx];
      if (band.kind !== "half") continue;
      const bandEl = bandEls[bandIdx];
      if (!bandEl) continue;
      const bandRect = bandEl.getBoundingClientRect();
      if (clientY >= bandRect.top && clientY <= bandRect.bottom) {
        const column: "left" | "right" =
          clientX < bandRect.left + bandRect.width / 2 ? "left" : "right";
        const colBlocks = (column === "left" ? band.left : band.right).filter(
          (b) => b.id !== draggingBlockId,
        );
        const nextAfterBandId =
          visibleBlocks
            .slice(band.endIdx + 1)
            .find((b) => b.id !== draggingBlockId)?.id ?? null;

        if (colBlocks.length === 0) {
          return {
            kind: "column",
            bandIdx,
            column,
            colSlotIdx: 0,
            insertBeforeBlockId: nextAfterBandId,
            isEmptyColumn: true,
          };
        }

        let colSlotIdx = colBlocks.length;
        for (let k = 0; k < colBlocks.length; k += 1) {
          const bEl = bandEl.querySelector<HTMLElement>(
            `[data-scratchpad-block="${CSS.escape(colBlocks[k].id)}"]`,
          );
          if (!bEl) continue;
          const r = bEl.getBoundingClientRect();
          if (clientY < r.top + r.height / 2) {
            colSlotIdx = k;
            break;
          }
        }
        const insertBeforeBlockId =
          colSlotIdx < colBlocks.length
            ? colBlocks[colSlotIdx].id
            : nextAfterBandId;
        return {
          kind: "column",
          bandIdx,
          column,
          colSlotIdx,
          insertBeforeBlockId,
          isEmptyColumn: false,
        };
      }
    }
  }

  let bandBoundary = canvasBands.length;
  for (let bandIdx = 0; bandIdx < canvasBands.length; bandIdx += 1) {
    const bandEl = bandEls[bandIdx];
    if (!bandEl) continue;
    const r = bandEl.getBoundingClientRect();
    if (clientY < r.top + r.height / 2) {
      bandBoundary = bandIdx;
      break;
    }
  }
  const startSearchIdx =
    bandBoundary < canvasBands.length
      ? canvasBands[bandBoundary].startIdx
      : visibleBlocks.length;
  const insertBeforeBlockId =
    visibleBlocks
      .slice(startSearchIdx)
      .find((b) => b.id !== draggingBlockId)?.id ?? null;

  return {
    kind: "band",
    bandBoundary,
    insertBeforeBlockId,
  };
}
