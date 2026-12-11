import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Database from "better-sqlite3";
import { MIGRATIONS, ScratchpadStore } from "../src/store.ts";

function makeStore(defaultAccessMode?: "read-only" | "private" | "open") {
  const db = new Database(":memory:");
  for (const sql of MIGRATIONS) db.exec(sql);
  return { db, store: new ScratchpadStore(db, { defaultAccessMode }) };
}

describe("Session metadata & cross-session permissions", () => {
  it("defaults to read-only: owner can read/write, other callers can read but not write until granted", () => {
    const { db, store } = makeStore();
    try {
      store.ensureSessionMeta("s-alpha", {
        owner: "claude:1",
        agent: "claude-code",
        workspace: "/repo/a",
        tags: ["data", "stack"],
      });
      store.setDoc("s-alpha", {
        title: "Alpha Scratchpad",
        blocks: [{ id: "m1", type: "markdown", content: "Hello" }],
      });

      // Owner has full access
      assert.equal(store.checkAccess("s-alpha", "claude:1", "read").allowed, true);
      assert.equal(store.checkAccess("s-alpha", "claude:1", "write").allowed, true);

      // Other caller can read, cannot write
      assert.equal(store.checkAccess("s-alpha", "bb:2", "read").allowed, true);
      const writeCheck = store.checkAccess("s-alpha", "bb:2", "write");
      assert.equal(writeCheck.allowed, false);
      assert.equal(writeCheck.accessMode, "read-only");
      assert.equal(writeCheck.owner, "claude:1");

      // Human always has full access
      assert.equal(
        store.checkAccess("s-alpha", null, "write", { isHuman: true }).allowed,
        true,
      );

      // Request -> Approve flow grants write access
      const req = store.requestAccess("s-alpha", "bb:2", "write", "Fix mermaid diagram");
      assert.equal(req.status, "pending");
      // Duplicate pending request from same requester reuses same id
      const req2 = store.requestAccess("s-alpha", "bb:2", "write", "Updated reason");
      assert.equal(req2.id, req.id);
      assert.equal(req2.reason, "Updated reason");

      const resolved = store.resolveAccessRequest("s-alpha", req.id, "approved", "claude:1");
      assert.equal(resolved.request.status, "approved");
      assert.equal(resolved.grant?.grantee, "bb:2");
      assert.equal(resolved.grant?.access, "write");

      // Now bb:2 can write
      assert.equal(store.checkAccess("s-alpha", "bb:2", "write").allowed, true);

      // Revoking removes write access
      assert.equal(store.revokeAccess("s-alpha", "bb:2"), true);
      assert.equal(store.checkAccess("s-alpha", "bb:2", "write").allowed, false);
    } finally {
      db.close();
    }
  });

  it("enforces private mode and redacts private session details in listSessions for non-owners", () => {
    const { db, store } = makeStore();
    try {
      store.ensureSessionMeta("s-priv", {
        owner: "claude:1",
        agent: "claude-code",
        workspace: "/repo/secret",
        accessMode: "private",
        tags: ["secret"],
      });
      store.setDoc("s-priv", {
        title: "Top Secret Plan",
        subtitle: "Do not leak",
        blocks: [{ id: "b1", type: "markdown", content: "classified" }],
      });

      // Non-owner denied both read and write
      assert.equal(store.checkAccess("s-priv", "bb:2", "read").allowed, false);
      assert.equal(store.checkAccess("s-priv", "bb:2", "write").allowed, false);

      // listSessions redacts title/counts for non-owner
      const asOther = store.listSessions({ caller: "bb:2" });
      assert.equal(asOther.length, 1);
      assert.equal(asOther[0].id, "s-priv");
      assert.equal(asOther[0].title, "(private)");
      assert.equal(asOther[0].blockCount, 0);
      assert.equal(asOther[0].owner, "claude:1");
      assert.equal(asOther[0].accessMode, "private");

      // Owner sees full metadata and title
      const asOwner = store.listSessions({ caller: "claude:1" });
      assert.equal(asOwner[0].title, "Top Secret Plan");
      assert.equal(asOwner[0].blockCount, 1);
      assert.deepEqual(asOwner[0].tags, ["secret"]);

      // Grant read access -> non-owner can read and see title, still cannot write
      store.grantAccess("s-priv", "bb:2", "read", "claude:1");
      assert.equal(store.checkAccess("s-priv", "bb:2", "read").allowed, true);
      assert.equal(store.checkAccess("s-priv", "bb:2", "write").allowed, false);
      const asGranted = store.listSessions({ caller: "bb:2" });
      assert.equal(asGranted[0].title, "Top Secret Plan");

      // Filtering by agent/tag/mode works
      assert.equal(store.listSessions({ agent: "claude-code" }).length, 1);
      assert.equal(store.listSessions({ agent: "codex" }).length, 0);
      assert.equal(store.listSessions({ tag: "secret" }).length, 1);
      assert.equal(store.listSessions({ accessMode: "private" }).length, 1);
      assert.equal(store.listSessions({ accessMode: "open" }).length, 0);
    } finally {
      db.close();
    }
  });

  it("searches sessions across metadata and readable content without leaking private content", () => {
    const { db, store } = makeStore();
    try {
      store.ensureSessionMeta("s-reg", {
        owner: "claude:1",
        agent: "claude-code",
        workspace: "/code/data-warehouse",
        tags: ["dbt"],
      });
      store.setDoc("s-reg", {
        title: "DATA-710 consolidation",
        tasks: [{ id: "t1", title: "Backfill dim_brands", status: "todo" }],
        blocks: [
          {
            id: "m1",
            type: "diagram",
            mermaid: "flowchart LR\n  int[int_registry_items] --> dim",
          },
        ],
      });

      store.ensureSessionMeta("s-locked", {
        owner: "claude:1",
        accessMode: "private",
      });
      store.setDoc("s-locked", {
        title: "Private Roadmap",
        blocks: [{ id: "b1", type: "markdown", content: "secret-codename-zephyr" }],
      });

      // Readable session matches by title, task, block content, workspace
      assert.deepEqual(
        store.listSessions({ caller: "bb:2", search: "int_registry_items" }).map((s) => s.id),
        ["s-reg"],
      );
      assert.deepEqual(
        store.listSessions({ caller: "bb:2", search: "dim_brands" }).map((s) => s.id),
        ["s-reg"],
      );
      assert.deepEqual(
        store.listSessions({ caller: "bb:2", workspace: "warehouse" }).map((s) => s.id),
        ["s-reg"],
      );

      // Private session content is NOT matched for unauthorized caller, but IS matched for owner
      assert.equal(
        store.listSessions({ caller: "bb:2", search: "zephyr" }).length,
        0,
      );
      assert.deepEqual(
        store.listSessions({ caller: "claude:1", search: "zephyr" }).map((s) => s.id),
        ["s-locked"],
      );
    } finally {
      db.close();
    }
  });
});
