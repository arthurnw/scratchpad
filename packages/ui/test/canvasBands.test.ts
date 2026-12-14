import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ScratchpadBlock } from "@arthurnw/scratchpad-core/schema";
import { groupBlocksIntoBands } from "../src/canvasBands.ts";

describe("groupBlocksIntoBands", () => {
  it("groups consecutive half-width blocks into independent left/right bands split by full blocks", () => {
    const blocks: ScratchpadBlock[] = [
      { id: "a", type: "markdown", content: "A" },
      { id: "b", type: "markdown", content: "B", width: "half", column: "left" },
      { id: "c", type: "markdown", content: "C", width: "half", column: "right" },
      { id: "d", type: "markdown", content: "D", width: "half", column: "right" },
      { id: "e", type: "markdown", content: "E", width: "full" },
      { id: "f", type: "markdown", content: "F", width: "half" },
    ];

    const bands = groupBlocksIntoBands(blocks);
    assert.equal(bands.length, 4);
    assert.equal(bands[0].kind, "full");
    assert.equal(bands[0].block.id, "a");

    assert.equal(bands[1].kind, "half");
    assert.deepEqual(bands[1].left.map((b) => b.id), ["b"]);
    assert.deepEqual(bands[1].right.map((b) => b.id), ["c", "d"]);
    assert.equal(bands[1].startIdx, 1);
    assert.equal(bands[1].endIdx, 3);

    assert.equal(bands[2].kind, "full");
    assert.equal(bands[2].block.id, "e");

    assert.equal(bands[3].kind, "half");
    assert.deepEqual(bands[3].left.map((b) => b.id), ["f"]);
    assert.deepEqual(bands[3].right.map((b) => b.id), []);
  });
});
