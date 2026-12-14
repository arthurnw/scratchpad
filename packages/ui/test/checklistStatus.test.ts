import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CHECKLIST_STATUS_ORDER,
  nextChecklistStatus,
} from "../src/checklistStatus.ts";

describe("checklist status cycling", () => {
  it("cycles through all four states in order and wraps back to todo", () => {
    assert.deepEqual(CHECKLIST_STATUS_ORDER, [
      "todo",
      "in_progress",
      "done",
      "blocked",
    ]);
    assert.equal(nextChecklistStatus("todo"), "in_progress");
    assert.equal(nextChecklistStatus("in_progress"), "done");
    assert.equal(nextChecklistStatus("done"), "blocked");
    assert.equal(nextChecklistStatus("blocked"), "todo");
  });
});
