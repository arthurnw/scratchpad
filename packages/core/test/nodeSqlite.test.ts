import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openNodeSqlite } from "../src/nodeSqlite.ts";
import { MIGRATIONS, ScratchpadStore } from "../src/store.ts";

describe("openNodeSqlite", () => {
  it("runs MIGRATIONS and round-trips ScratchpadStore operations", () => {
    const db = openNodeSqlite(":memory:");
    try {
      for (const sql of MIGRATIONS) db.exec(sql);
      const store = new ScratchpadStore(db);

      const doc = store.setDoc("session-1", {
        title: "Test Pad",
        blocks: [{ id: "b1", type: "markdown", content: "Hello from node:sqlite" }],
      });
      assert.equal(doc.title, "Test Pad");
      assert.equal(doc.blocks.length, 1);

      const loaded = store.get("session-1");
      assert.ok(loaded);
      assert.equal(loaded.title, "Test Pad");

      const txResult = db.transaction(() => {
        store.delete("session-1");
        return store.get("session-1");
      })();
      assert.equal(txResult, null);
    } finally {
      db.close();
    }
  });
});
