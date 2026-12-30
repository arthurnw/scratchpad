import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import Database from "better-sqlite3";
import {
  buildPortableSnapshot,
  renderExportHtml,
  slugifyFilename,
} from "../src/export.ts";
import {
  countPendingUserUpdates,
  formatAnnotationsForChat,
  formatCompactOutline,
  formatPendingUserUpdatesNotice,
  formatTextDiffSnippet,
  getPageOpenActionCounts,
  summarizeDocumentForAgent,
} from "../src/format.ts";
import { ScratchpadPrefsStore } from "../src/prefs.ts";
import { DEFAULT_PREFS } from "../src/schema.ts";
import { MIGRATIONS, ScratchpadStore } from "../src/store.ts";

function createStore() {
  const db = new Database(":memory:");
  for (const sql of MIGRATIONS) {
    db.exec(sql);
  }
  return new ScratchpadStore(db);
}

describe("ScratchpadStore", () => {
  it("creates, reads, and incrementally updates blocks while preserving annotations", () => {
    const store = createStore();

    const doc1 = store.setDoc("thr_1", {
      title: "Auth migration plan",
      subtitle: "Phase 1",
      blocks: [
        {
          id: "intro",
          type: "markdown",
          title: "Overview",
          content: "Move session cookies to signed JWTs.",
        },
        {
          id: "tasks",
          type: "checklist",
          title: "Steps",
          items: [
            { id: "t1", title: "Add key rotation", status: "todo" },
            { id: "t2", title: "Update middleware", status: "in_progress" },
          ],
        },
      ],
    });

    assert.equal(doc1.revision, 1);
    assert.equal(doc1.blocks.length, 2);
    assert.equal(store.getAmbientHint("thr_1"), null);

    // User adds a quote annotation and checks off an item
    const doc2 = store.addAnnotation("thr_1", {
      blockId: "intro",
      anchor: { kind: "quote", quote: "signed JWTs" },
      body: "Use short-lived tokens + refresh rotation.",
    });
    assert.equal(doc2.annotations.length, 1);
    assert.equal(doc2.userMutatedSinceAgentRead, true);

    const doc3 = store.toggleChecklistItem("thr_1", "tasks", "t1", "done");
    const tasksBlock = doc3.blocks.find((b) => b.id === "tasks");
    assert.equal(tasksBlock?.type, "checklist");
    if (tasksBlock?.type === "checklist") {
      assert.equal(tasksBlock.items[0].status, "done");
    }

    // Ambient hint should report both the annotation and user edits
    const hint = store.getAmbientHint("thr_1");
    assert.ok(hint?.includes("1 unresolved user annotation"));
    assert.ok(hint?.includes("1 manual user edit"));

    // Agent upserts a new block — existing annotation and unread user mutation flag are preserved
    const doc4 = store.upsertBlock("thr_1", {
      block: {
        id: "metrics",
        type: "metrics",
        items: [{ label: "Latency", value: 42, unit: "ms" }],
      },
      position: "start",
    });
    assert.equal(doc4.blocks[0].id, "metrics");
    assert.equal(doc4.annotations.length, 1);
    assert.equal(doc4.userMutatedSinceAgentRead, true);
    assert.equal(doc4.pendingEdits.length, 1);
    assert.ok(formatCompactOutline(doc4).includes("1 pending edit"));
    const pendingNotice = formatPendingUserUpdatesNotice(doc4);
    assert.ok(pendingNotice?.includes("1 manual user edit"));
    assert.ok(pendingNotice?.includes("Add key rotation"));
    assert.ok(pendingNotice?.includes("Use short-lived tokens + refresh rotation."));

    // Agent reads & formats
    const summary = summarizeDocumentForAgent(doc4);
    assert.ok(summary.includes("Auth migration plan"));
    assert.ok(summary.includes("signed JWTs"));
    assert.ok(summary.includes("[done] (t1) Add key rotation"));

    // Format for chat includes annotation ID so the agent can reply/resolve directly
    const noteId = doc4.annotations[0].id;
    const chatText = formatAnnotationsForChat(doc4, true);
    assert.ok(chatText.includes(`(${noteId})`));
    assert.ok(chatText.includes("Use short-lived tokens + refresh rotation."));

    // Ambient hint instructs replying in-thread and resolving
    const proactiveHint = store.getAmbientHint("thr_1", { proactive: true });
    assert.ok(proactiveHint?.includes("scratchpad_reply"));
    assert.ok(proactiveHint?.includes("resolve addressed notes"));

    // Agent reads (clears pending edits) and resolves annotation -> clears ambient hint
    store.markAgentRead("thr_1");
    // Agent resolves with a reply -> reply nests inside the thread, not as a separate note
    const resolvedDoc = store.resolveAnnotation(
      "thr_1",
      noteId,
      true,
      true,
      "Updated to use short-lived tokens.",
    );
    assert.equal(resolvedDoc.annotations.length, 1);
    assert.equal(resolvedDoc.annotations[0].replies.length, 1);
    assert.equal(resolvedDoc.annotations[0].replies[0].author, "agent");
    assert.equal(store.getAmbientHint("thr_1"), null);

    // User replying to a resolved thread reopens it
    const reopened = store.replyToAnnotation("thr_1", noteId, {
      body: "What about refresh token TTL?",
      author: "user",
    });
    assert.equal(reopened.annotations[0].resolved, false);
    assert.equal(reopened.annotations[0].replies.length, 2);
  });

  it("updates decision weights and selected option", () => {
    const store = createStore();
    store.setDoc("thr_2", {
      title: "DB choice",
      blocks: [
        {
          id: "dec",
          type: "decision",
          criteria: [
            { id: "ops", label: "Ops simplicity", weight: 5 },
            { id: "scale", label: "Write scale", weight: 5 },
          ],
          options: [
            { id: "sqlite", name: "SQLite", scores: { ops: 10, scale: 4 } },
            { id: "pg", name: "Postgres", scores: { ops: 6, scale: 9 } },
          ],
        },
      ],
    });

    const updatedWeightsOnly = store.updateDecision("thr_2", "dec", {
      weights: { ops: 8 },
    });
    assert.equal(
      Object.prototype.hasOwnProperty.call(
        updatedWeightsOnly.blocks[0],
        "selectedOptionId",
      ),
      false,
    );

    const updated = store.updateDecision("thr_2", "dec", {
      weights: { ops: 9 },
      selectedOptionId: "sqlite",
    });
    const block = updated.blocks[0];
    assert.equal(block.type, "decision");
    if (block.type === "decision") {
      assert.equal(block.criteria[0].weight, 9);
      assert.equal(block.selectedOptionId, "sqlite");
    }
    assert.equal(updated.pendingEdits.length, 1);

    const chatText = formatAnnotationsForChat(updated, true);
    assert.ok(chatText.includes("Selected option: SQLite"));
    assert.ok(chatText.includes("Ops simplicity=9"));
  });

  it("tracks pending manual edits and clears them after send or agent read", () => {
    const store = createStore();
    store.setDoc("thr_4", {
      title: "Co-edit test",
      layout: "<p>Hello world</p>",
      blocks: [
        {
          id: "tasks",
          type: "checklist",
          items: [{ id: "i1", title: "Draft spec", status: "todo" }],
        },
        {
          id: "tbl",
          type: "table",
          columns: [{ key: "name", label: "Name" }],
          rows: [{ name: "Alpha" }],
        },
      ],
    });

    store.updateLayout("thr_4", "<p>Hello team</p>", {
      summary: "Edited <p> text",
      before: "Hello world",
      after: "Hello team",
    });
    store.editChecklist("thr_4", "tasks", { kind: "add", title: "Ship v1" });
    const afterTable = store.updateTableCell("thr_4", "tbl", 0, "name", "Beta");

    assert.equal(afterTable.pendingEdits.length, 3);
    const chat = formatAnnotationsForChat(afterTable, true);
    assert.ok(!chat.includes("### Edits"));
    assert.ok(chat.includes("Hello world"));
    assert.ok(chat.includes("Hello team"));
    assert.ok(chat.includes("Ship v1"));
    assert.ok(chat.includes("Beta"));

    // When both edits and notes exist, section headers separate them
    const withNote = store.addAnnotation("thr_4", {
      blockId: "tbl",
      body: "Double-check row 1",
    });
    const chatWithBoth = formatAnnotationsForChat(withNote, true);
    assert.ok(chatWithBoth.includes("### Edits (3)"));
    assert.ok(chatWithBoth.includes("### Notes (1)"));

    const cleared = store.clearPendingEdits("thr_4");
    assert.equal(cleared?.pendingEdits.length, 0);
  });

  it("centers diff snippets on changes beyond the first 140 characters", () => {
    const prefix = "A".repeat(180);
    const diff = formatTextDiffSnippet(
      `${prefix} old ending here`,
      `${prefix} new ending here`,
    );
    assert.ok(diff.includes("old ending here"));
    assert.ok(diff.includes("new ending here"));
  });

  it("updates interactive inputs block and records coalesced pending edits", () => {
    const store = createStore();
    store.setDoc("thr_5", {
      title: "Tuning",
      blocks: [
        {
          id: "cfg",
          type: "inputs",
          fields: [
            { id: "tokens", type: "slider", label: "Max tokens", min: 5, max: 50, defaultValue: 20, unit: "k" },
            { id: "cache", type: "toggle", label: "Enable cache", defaultValue: true },
          ],
        },
      ],
    });

    store.updateInputs("thr_5", "cfg", { tokens: 30 });
    const next = store.updateInputs("thr_5", "cfg", { cache: false });

    assert.equal(next.pendingEdits.length, 1);
    const chat = formatAnnotationsForChat(next, true);
    assert.ok(chat.includes("Max tokens=30"));
    assert.ok(chat.includes("Enable cache=false"));

    const summary = summarizeDocumentForAgent(next);
    assert.ok(summary.includes("Max tokens=30"));
  });

  it("records revision history and restores prior revisions cleanly", () => {
    const store = createStore();
    const r1 = store.setDoc("thr_6", {
      title: "Version 1",
      blocks: [{ id: "m1", type: "markdown", content: "Original text" }],
    });
    const r2 = store.updateMarkdownBlock("thr_6", "m1", "Edited text");
    assert.equal(r2.revision, r1.revision + 1);

    const revs = store.listRevisions("thr_6");
    assert.equal(revs.length, 2);
    assert.equal(revs[0].revision, r2.revision);
    assert.equal(revs[1].revision, r1.revision);

    const restored = store.restoreRevision("thr_6", r1.revision);
    assert.equal(restored.revision, r2.revision + 1);
    const blk = restored.blocks[0];
    assert.equal(blk.type, "markdown");
    if (blk.type === "markdown") {
      assert.equal(blk.content, "Original text");
    }
  });

  it("supports board card moves, acceptance toggles, and variant picks", () => {
    const store = createStore();
    store.setDoc("thr_7", {
      title: "v2 blocks",
      blocks: [
        {
          id: "kanban",
          type: "board",
          columns: [
            { id: "todo", title: "To Do", cards: [{ id: "c1", title: "Build MCP" }] },
            { id: "done", title: "Done", cards: [] },
          ],
        },
        {
          id: "acc",
          type: "acceptance",
          items: [{ id: "a1", criterion: "Tests pass", status: "pending" }],
        },
        {
          id: "var",
          type: "variants",
          options: [
            { id: "v1", label: "Option A" },
            { id: "v2", label: "Option B" },
          ],
        },
      ],
    });

    const d1 = store.moveBoardCard("thr_7", "kanban", "c1", "done");
    const board = d1.blocks[0];
    assert.equal(board.type, "board");
    if (board.type === "board") {
      assert.equal(board.columns[0].cards.length, 0);
      assert.equal(board.columns[1].cards[0].id, "c1");
    }

    const d2 = store.updateAcceptanceStatus("thr_7", "acc", "a1", "passed");
    const d2b = store.updateAcceptanceStatus("thr_7", "acc", "a1", "failed");
    const d2Chat = formatAnnotationsForChat(d2b, true);
    assert.ok(d2Chat.includes(`"Tests pass" (a1) (“pending” → “failed”)`));
    assert.ok(!d2Chat.includes("passed → failed"));
    // Restore to passed for the rest of the test
    store.updateAcceptanceStatus("thr_7", "acc", "a1", "passed");
    const d3 = store.selectVariant("thr_7", "var", "v2");
    assert.equal(d3.pendingEdits.length, 3);
    const summary = summarizeDocumentForAgent(d3);
    assert.ok(summary.includes("Done (1)"));
    assert.ok(summary.includes("1/1 passed"));
    assert.ok(summary.includes("selected=Option B"));
  });

  it("supports first-class canonical tasks with granular add/update/list/reorder/remove", () => {
    const store = createStore();
    store.setDoc("thr_8", {
      title: "Canonical Tasks Demo",
      blocks: [
        { id: "cl", type: "checklist", source: "tasks", items: [] },
        { id: "kb", type: "board", source: "tasks", columns: [] },
      ],
    });

    const { task: t1 } = store.addTask(
      "thr_8",
      { title: "Design schema", tag: "core", priority: "high" },
      true,
    );
    const { task: t2 } = store.addTask(
      "thr_8",
      { title: "Wire MCP tools", tag: "mcp", status: "in_progress" },
      true,
    );

    assert.equal(store.listTasks("thr_8").length, 2);
    assert.equal(store.listTasks("thr_8", { status: ["in_progress"] }).length, 1);
    assert.equal(store.listTasks("thr_8", { tag: "core" }).length, 1);

    const updated = store.updateTask("thr_8", t1.id, { status: "done" }, false);
    assert.equal(updated.pendingEdits.length, 1);
    assert.equal(updated.tasks[0].status, "done");

    // Reverting the same task back to its original status drops the no-op pending edit
    const reverted = store.updateTask("thr_8", t1.id, { status: "todo" }, false);
    assert.equal(reverted.pendingEdits.length, 0);

    // Multi-step status cycling coalesces to a single net transition without duplicates
    store.updateTask("thr_8", t1.id, { status: "in_progress" }, false);
    store.updateTask("thr_8", t1.id, { status: "done" }, false);
    const cycled = store.updateTask("thr_8", t1.id, { status: "blocked" }, false);
    assert.equal(cycled.pendingEdits.length, 1);
    const cycledChat = formatAnnotationsForChat(cycled, true);
    assert.ok(
      cycledChat.includes(`- [tasks] "Design schema" (${t1.id}): status (“todo” → “blocked”)`),
      `Unexpected cycled chat: ${cycledChat}`,
    );
    assert.ok(!cycledChat.includes("done → blocked"));

    // Renaming a task doesn't clobber its coalesced status edit
    const renamed = store.updateTask("thr_8", t1.id, { title: "Finalize schema" }, false);
    assert.equal(renamed.pendingEdits.length, 2);
    const renamedChat = formatAnnotationsForChat(renamed, true);
    assert.ok(renamedChat.includes(`Renamed (${t1.id}) (“Design schema” → “Finalize schema”)`));
    assert.ok(renamedChat.includes(`status (“todo” → “blocked”)`));

    // Mark done again for the rest of the test
    store.updateTask("thr_8", t1.id, { status: "done" }, false);

    const reordered = store.reorderTasks("thr_8", [t2.id, t1.id], false);
    assert.equal(reordered.tasks[0].id, t2.id);

    const removed = store.removeTask("thr_8", t2.id, true);
    assert.equal(removed.tasks.length, 1);
    assert.ok(summarizeDocumentForAgent(removed).includes("Canonical Tasks (1/1 done)"));
  });

  it("updates annotation and reply bodies and images", () => {
    const store = createStore();
    store.setDoc("thr_edit_notes", {
      blocks: [{ id: "m1", type: "markdown", content: "hi" }],
    });
    const addedDoc = store.addAnnotation("thr_edit_notes", {
      blockId: "m1",
      body: "Original note",
      images: ["note_a.png"],
    });
    const noteId = addedDoc.annotations[0].id;
    store.markAgentRead("thr_edit_notes");

    const editedDoc = store.updateAnnotation("thr_edit_notes", noteId, {
      body: "Updated note",
      images: [],
    });
    const edited = editedDoc.annotations[0];
    assert.equal(edited.body, "Updated note");
    assert.equal(edited.images, undefined);
    assert.ok(edited.updatedAt);
    assert.equal(editedDoc.userMutatedSinceAgentRead, true);

    const repliedDoc = store.replyToAnnotation("thr_edit_notes", noteId, {
      body: "Initial reply",
      author: "user",
    });
    const replyId = repliedDoc.annotations[0].replies[0].id;

    const editedReplyDoc = store.updateAnnotationReply(
      "thr_edit_notes",
      noteId,
      replyId,
      { body: "Edited reply", images: ["rep_1.png"] },
    );
    const editedReply = editedReplyDoc.annotations[0].replies[0];
    assert.equal(editedReply.body, "Edited reply");
    assert.deepEqual(editedReply.images, ["rep_1.png"]);
    assert.ok(editedReply.updatedAt);

    assert.throws(
      () => store.updateAnnotation("thr_edit_notes", "missing", { body: "x" }),
      /not found/,
    );
    assert.throws(
      () => store.updateAnnotation("thr_edit_notes", noteId, { body: "   " }),
      /cannot be empty/,
    );
    assert.throws(
      () =>
        store.updateAnnotationReply("thr_edit_notes", noteId, "missing", {
          body: "x",
        }),
      /not found/,
    );
  });

  it("stores and formats rect annotations with optional excerpt", () => {
    const store = createStore();
    store.setDoc("thr_rect", {
      title: "Architecture",
      blocks: [
        { id: "arch", type: "diagram", title: "Pipeline", mermaid: "graph LR; A-->B" },
      ],
    });
    const doc1 = store.addAnnotation("thr_rect", {
      blockId: "arch",
      body: "Rename this node",
      anchor: {
        kind: "rect",
        x: 12.4,
        y: 28.6,
        width: 30.2,
        height: 15.8,
        excerpt: "Drafts view DIM_SURVEY_CODEBOOK_DRAFTS",
      },
    });
    const note = doc1.annotations[0];
    assert.equal(note.anchor?.kind, "rect");
    if (note.anchor?.kind === "rect") {
      assert.equal(note.anchor.x, 12.4);
      assert.equal(note.anchor.excerpt, "Drafts view DIM_SURVEY_CODEBOOK_DRAFTS");
    }

    const chatText = formatAnnotationsForChat(doc1, true);
    assert.ok(
      chatText.includes("Area (12%, 29%, 30×16%): “Drafts view DIM_SURVEY_CODEBOOK_DRAFTS”"),
      `Unexpected chatText: ${chatText}`,
    );
    assert.ok(chatText.includes("Rename this node"));

    assert.throws(() =>
      store.addAnnotation("thr_rect", {
        blockId: "arch",
        body: "Zero width",
        anchor: { kind: "rect", x: 10, y: 10, width: 0, height: 10 },
      }),
    );
    assert.throws(() =>
      store.addAnnotation("thr_rect", {
        blockId: "arch",
        body: "Out of bounds",
        anchor: { kind: "rect", x: 80, y: 10, width: 30, height: 10 },
      }),
    );
  });

  it("deletes scratchpad on clear", () => {
    const store = createStore();
    store.setDoc("thr_3", {
      blocks: [{ id: "m1", type: "markdown", content: "hi" }],
    });
    assert.ok(store.get("thr_3"));
    assert.equal(store.delete("thr_3"), true);
    assert.equal(store.get("thr_3"), null);
  });

  it("reads and atomically updates per-machine prefs.json", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sp-prefs-"));
    try {
      const prefsPath = path.join(tmpDir, "prefs.json");
      const prefs = new ScratchpadPrefsStore(prefsPath);
      assert.equal(prefs.get().theme, "paper");
      assert.equal(prefs.get().fonts.scale, 1);
      assert.equal(prefs.get().sidebarOpen, true);

      const updated = prefs.update({
        theme: "midnight",
        fonts: { heading: "hedvig-serif", scale: 1.15 },
        railWidth: 320,
        sidebarOpen: false,
      });
      assert.equal(updated.theme, "midnight");
      assert.equal(updated.fonts.heading, "hedvig-serif");
      assert.equal(updated.fonts.body, "geist");
      assert.equal(updated.fonts.scale, 1.15);
      assert.equal(updated.railWidth, 320);
      assert.equal(updated.sidebarOpen, false);

      // Fresh instance reads persisted file
      const reloaded = new ScratchpadPrefsStore(prefsPath).get();
      assert.deepEqual(reloaded, updated);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("builds a portable HTML export snapshot with inlined code and images", async () => {
    const store = createStore();
    const doc = store.setDoc("thr_exp", {
      title: "Q4 Architecture Review!",
      blocks: [
        { id: "c1", type: "code", path: "src/app.ts", from: 1, to: 3 },
        { id: "i1", type: "image", src: "shot.png" },
      ],
    });
    const prefs = new ScratchpadPrefsStore(path.join(os.tmpdir(), "nonexistent-sp-prefs.json")).get();
    const snap = await buildPortableSnapshot(doc, prefs, {
      readSnippet: async () => "const x = 1;",
      readImageDataUrl: async () => "data:image/png;base64,AAAA",
    });

    assert.equal(snap.doc.blocks[0].type, "code");
    if (snap.doc.blocks[0].type === "code") {
      assert.equal(snap.doc.blocks[0].content, "const x = 1;");
    }
    assert.equal(snap.doc.blocks[1].type, "image");
    if (snap.doc.blocks[1].type === "image") {
      assert.equal(snap.doc.blocks[1].src, "data:image/png;base64,AAAA");
    }

    const html = renderExportHtml(
      "<html><head><title>Scratchpad</title><!--SCRATCHPAD_SNAPSHOT--></head><body></body></html>",
      snap,
    );
    assert.ok(html.includes("<title>Q4 Architecture Review! — Scratchpad</title>"));
    assert.ok(html.includes('id="__SCRATCHPAD_SNAPSHOT__"'));
    assert.equal(slugifyFilename(doc.title), "q4-architecture-review.html");
  });

  it("isolates personal notes from agent state, supports multi-page sub-tabs, and builds proactive ambient hints", () => {
    const store = createStore();

    // Personal notes work even before any agent canvas exists
    assert.equal(store.getPersonalNotes("t1").html, "");
    const saved = store.savePersonalNotes("t1", "<h2>Backlog</h2><ul><li>Idea</li></ul>");
    assert.ok(saved.updatedAt);
    assert.equal(store.getAmbientHint("t1"), null);

    // Proactive hint works on empty thread and respects pageSplitThreshold
    const proactiveHint = store.getAmbientHint("t1", {
      proactive: true,
      pageSplitThreshold: "compact",
    });
    assert.ok(proactiveHint && /outgrows a chat message/i.test(proactiveHint));
    assert.ok(proactiveHint && proactiveHint.includes(">3 blocks"));

    // Agent setDoc does not touch personal notes
    store.setDoc("t1", {
      title: "Multi-page Demo",
      blocks: [{ id: "overview_md", type: "markdown", content: "Overview" }],
    });
    assert.equal(
      store.getPersonalNotes("t1").html,
      "<h2>Backlog</h2><ul><li>Idea</li></ul>",
    );

    // Upserting a block with pageId auto-seeds Overview + creates new sub-tab
    const withPage = store.upsertBlock("t1", {
      block: { id: "mockup_1", type: "html", html: "<div>Mockup</div>" },
      pageId: "mockup",
      pageTitle: "UI Mockup",
    });
    assert.equal(withPage.pages?.length, 2);
    assert.equal(withPage.pages?.[0].id, "overview");
    assert.deepEqual(withPage.pages?.[0].blockIds, ["overview_md"]);
    assert.equal(withPage.pages?.[1].id, "mockup");
    assert.equal(withPage.pages?.[1].title, "UI Mockup");
    assert.deepEqual(withPage.pages?.[1].blockIds, ["mockup_1"]);
  });

  it("supports interactive choices blocks (single-select, multi-select, otherText, summaries, and chat export)", () => {
    const store = createStore();
    store.setDoc("thr_choices", {
      title: "Open decisions",
      blocks: [
        {
          id: "needs-you",
          type: "choices",
          title: "Needs you",
          questions: [
            {
              id: "health-pii",
              question: "May Health caller names live in standard Mart?",
              detail: "Open Devin thread on #8284.",
              tag: "DATA-1031",
              allowOther: true,
              selectedIds: [],
              options: [
                {
                  id: "accept",
                  label: "Accept & resolve Devin thread",
                  recommended: true,
                },
                {
                  id: "drop",
                  label: "Drop name columns",
                  description: "Check readers first.",
                },
                { id: "ask-umair", label: "Ask Umair" },
              ],
            },
            {
              id: "notify",
              question: "Which channels should get notified?",
              multiSelect: true,
              allowOther: true,
              selectedIds: [],
              options: [
                { id: "slack", label: "Slack" },
                { id: "email", label: "Email" },
              ],
            },
          ],
        },
      ],
    });

    // Initial summary shows 0/2 answered
    const beforeSummary = summarizeDocumentForAgent(store.get("thr_choices")!);
    assert.ok(beforeSummary.includes("0/2 answered"));
    assert.ok(beforeSummary.includes("[open] (health-pii)"));

    // Single-select pick
    const picked1 = store.updateChoice("thr_choices", "needs-you", "health-pii", {
      selectedIds: ["accept"],
    });
    const b1 = picked1.blocks[0];
    assert.equal(b1.type, "choices");
    if (b1.type === "choices") {
      assert.deepEqual(b1.questions[0].selectedIds, ["accept"]);
      assert.equal(b1.questions[0].otherText, undefined);
    }

    // Switching single-select to otherText clears selectedIds
    const pickedOther = store.updateChoice(
      "thr_choices",
      "needs-you",
      "health-pii",
      { otherText: "Wait for legal review" },
    );
    const b2 = pickedOther.blocks[0];
    if (b2.type === "choices") {
      assert.deepEqual(b2.questions[0].selectedIds, []);
      assert.equal(b2.questions[0].otherText, "Wait for legal review");
    }

    // Multi-select supports multiple options + otherText simultaneously
    const pickedMulti = store.updateChoice(
      "thr_choices",
      "needs-you",
      "notify",
      { selectedIds: ["slack", "email"], otherText: "PagerDuty" },
    );
    const b3 = pickedMulti.blocks[0];
    if (b3.type === "choices") {
      assert.deepEqual(b3.questions[1].selectedIds, ["slack", "email"]);
      assert.equal(b3.questions[1].otherText, "PagerDuty");
    }

    // Pending edits coalesce per question (2 questions → 2 pending edits)
    assert.equal(pickedMulti.pendingEdits.length, 2);

    // Agent summary reflects both answered questions cleanly
    const afterSummary = summarizeDocumentForAgent(pickedMulti);
    assert.ok(afterSummary.includes("2/2 answered"));
    assert.ok(afterSummary.includes("Other: Wait for legal review"));
    assert.ok(afterSummary.includes("Slack, Email, Other: PagerDuty"));

    // Chat formatting includes choices both with pendingEdits and after clearing pendingEdits
    const chatWithEdits = formatAnnotationsForChat(pickedMulti, true);
    assert.ok(chatWithEdits.includes("Wait for legal review"));
    const cleared = store.clearPendingEdits("thr_choices")!;
    const chatAfterClear = formatAnnotationsForChat(cleared, true);
    assert.ok(chatAfterClear.includes("Picked: Other: Wait for legal review"));
    assert.ok(chatAfterClear.includes("Picked: Slack, Email, Other: PagerDuty"));

    // Rejects unknown option IDs
    assert.throws(() =>
      store.updateChoice("thr_choices", "needs-you", "health-pii", {
        selectedIds: ["nonexistent"],
      }),
    );

    // Rejects otherText when allowOther is false
    store.upsertBlock("thr_choices", {
      block: {
        id: "strict-choice",
        type: "choices",
        questions: [
          {
            id: "yn",
            question: "Proceed?",
            allowOther: false,
            selectedIds: [],
            options: [
              { id: "yes", label: "Yes" },
              { id: "no", label: "No" },
            ],
          },
        ],
      },
    });
    assert.throws(() =>
      store.updateChoice("thr_choices", "strict-choice", "yn", {
        otherText: "Maybe later",
      }),
    );

    // Ambient hint guides agents to use `choices` for open decisions
    const hint = store.getAmbientHint("thr_choices", { proactive: true });
    assert.ok(hint && hint.includes("`choices`"));
  });

  it("supports collapsible/collapsed on any block, page open-action counts, and compact structural outlines", () => {
    const store = createStore();
    let doc = store.setDoc("thr_lifecycle", {
      title: "Migration Tracker",
      subtitle: "PR #8286 ready; 1 open decision",
      pages: [
        { id: "overview", title: "Overview", blockIds: ["open-q", "prs"] },
        { id: "deep-dive", title: "Thin view speed", blockIds: ["timings", "arch"] },
      ],
      blocks: [
        {
          id: "open-q",
          type: "choices",
          title: "Needs you",
          questions: [
            {
              id: "bot-points",
              question: "Make all four bot points follow-ups?",
              allowOther: true,
              selectedIds: [],
              options: [
                { id: "yes", label: "Yes", recommended: true },
                { id: "no", label: "No" },
              ],
            },
          ],
        },
        {
          id: "prs",
          type: "table",
          title: "Open PRs",
          columns: [{ key: "pr", label: "PR" }],
          rows: [{ pr: "#8286" }],
        },
        {
          id: "timings",
          type: "table",
          title: "Dev timings (settled)",
          collapsible: true,
          collapsed: true,
          columns: [{ key: "q", label: "Query" }],
          rows: [{ q: "A" }],
        },
        {
          id: "arch",
          type: "diagram",
          title: "Join graph",
          collapsed: true,
          mermaid: "flowchart LR\n  A --> B",
        },
      ],
    });

    // Non-markdown blocks preserve collapsible/collapsed fields
    const timings = doc.blocks.find((b) => b.id === "timings");
    const arch = doc.blocks.find((b) => b.id === "arch");
    assert.equal(timings?.collapsible, true);
    assert.equal(timings?.collapsed, true);
    assert.equal(arch?.collapsed, true);

    // Add a block annotation on Overview and a page-scoped rect annotation on deep-dive
    doc = store.addAnnotation("thr_lifecycle", {
      blockId: "prs",
      body: "Update #8286 status",
      author: "user",
    });
    doc = store.addAnnotation("thr_lifecycle", {
      blockId: "__canvas__",
      anchor: { kind: "rect", x: 10, y: 10, width: 20, height: 20, pageId: "deep-dive" },
      body: "Check timing row",
      author: "user",
    });

    const overviewCounts = getPageOpenActionCounts(doc, doc.pages![0]);
    assert.deepEqual(overviewCounts, {
      openChoices: 1,
      openAnnotations: 1,
      total: 2,
    });
    const deepDiveCounts = getPageOpenActionCounts(doc, doc.pages![1]);
    assert.deepEqual(deepDiveCounts, {
      openChoices: 0,
      openAnnotations: 1,
      total: 1,
    });

    // Compact outline and agent summary report tabs, collapsed blocks, open choices, and open notes
    const outline = formatCompactOutline(doc);
    assert.ok(outline.includes("4 blocks, 2 tabs, 2 collapsed, 1 open choice, 2 open notes"));
    assert.ok(outline.includes("Overview (2 blocks, 1 open choice, 1 open note)"));
    assert.ok(outline.includes("Thin view speed (2 blocks, 2 collapsed, 1 open note)"));

    const summary = summarizeDocumentForAgent(doc);
    assert.ok(!summary.includes(outline));
    assert.ok(summary.includes("**Overview** (overview): [open-q, prs] — 1 open choice, 1 open note"));
    assert.ok(summary.includes("**Thin view speed** (deep-dive): [timings, arch] — 2 collapsed, 1 open note"));
    assert.ok(summary.includes("**Dev timings (settled) (timings)** [collapsed]"));
    assert.ok(summary.includes("**Join graph (arch)** [collapsed]"));

    // Answering the choice drops Overview openChoices to 0
    doc = store.updateChoice("thr_lifecycle", "open-q", "bot-points", {
      selectedIds: ["yes"],
    })!;
    assert.equal(getPageOpenActionCounts(doc, doc.pages![0]).openChoices, 0);

    // Ambient hint includes current-state lifecycle guidance and three shapes
    const hint = store.getAmbientHint("thr_lifecycle", { proactive: true })!;
    assert.ok(hint.includes("Treat Scratchpad as current state, not an append-only log"));
    assert.ok(hint.includes("Match the canvas shape to the task"));
  });

  it("toggleChecklistItem supports all statuses, byAgent, and task-backed checklists", () => {
    const store = createStore();
    store.setDoc("thr_chk", {
      title: "Checklist states",
      tasks: [{ id: "tsk_1", title: "Canonical task", status: "todo" }],
      blocks: [
        {
          id: "inline",
          type: "checklist",
          items: [{ id: "i1", title: "Inline item", status: "todo" }],
        },
        {
          id: "projected",
          type: "checklist",
          source: "tasks",
          items: [],
        },
      ],
    });

    // Agent update on inline checklist does not flag userMutatedSinceAgentRead
    const afterAgent = store.toggleChecklistItem(
      "thr_chk",
      "inline",
      "i1",
      "in_progress",
      true,
    );
    const inlineBlock = afterAgent.blocks.find((b) => b.id === "inline");
    assert.equal(inlineBlock?.type, "checklist");
    assert.equal(inlineBlock.items[0]?.status, "in_progress");
    assert.equal(afterAgent.userMutatedSinceAgentRead, false);
    assert.equal(afterAgent.pendingEdits.length, 0);

    // User update on inline checklist records pending edit and sets blocked
    const afterUser = store.toggleChecklistItem(
      "thr_chk",
      "inline",
      "i1",
      "blocked",
      false,
    );
    const inlineBlock2 = afterUser.blocks.find((b) => b.id === "inline");
    assert.equal(inlineBlock2?.type, "checklist");
    assert.equal(inlineBlock2.items[0]?.status, "blocked");
    assert.equal(afterUser.userMutatedSinceAgentRead, true);
    assert.equal(afterUser.pendingEdits.length, 1);

    // Subsequent user toggle coalesces to a single net transition without duplicates
    const afterUser2 = store.toggleChecklistItem(
      "thr_chk",
      "inline",
      "i1",
      "done",
      false,
    );
    assert.equal(afterUser2.pendingEdits.length, 1);
    const chkChat = formatAnnotationsForChat(afterUser2, true);
    assert.ok(chkChat.includes(`- [checklist (inline)] "Inline item" (i1): status (“in_progress” → “done”)`));
    assert.ok(!chkChat.includes("blocked → done"));

    // Calling toggleChecklistItem on a task-backed checklist delegates to tasks
    const afterTaskToggle = store.toggleChecklistItem(
      "thr_chk",
      "projected",
      "tsk_1",
      "done",
      true,
    );
    assert.equal(afterTaskToggle.tasks[0]?.status, "done");
  });

  it("tracks user-initiated block inserts, updates, page positioning, and removals", () => {
    const store = createStore();

    // User creates a checklist on a brand-new empty session
    const created = store.upsertBlock(
      "thr_user_blocks",
      {
        block: {
          id: "checklist_1",
          type: "checklist",
          title: "Launch checklist",
          items: [],
        },
      },
      false,
    );
    assert.equal(created.blocks.length, 1);
    assert.equal(created.userMutatedSinceAgentRead, true);
    assert.equal(created.lastAgentReadRevision, 0);
    assert.equal(created.pendingEdits.length, 1);
    assert.ok(
      created.pendingEdits[0].summary.includes('Added checklist block "Launch checklist"'),
    );

    // User renames the block; repeated updates coalesce by block id
    const renamed1 = store.upsertBlock(
      "thr_user_blocks",
      {
        block: {
          id: "checklist_1",
          type: "checklist",
          title: "Pre-flight",
          items: [],
        },
      },
      false,
    );
    const renamed2 = store.upsertBlock(
      "thr_user_blocks",
      {
        block: {
          id: "checklist_1",
          type: "checklist",
          title: "Release checklist",
          items: [],
        },
      },
      false,
    );
    assert.equal(renamed1.pendingEdits.length, 2);
    assert.equal(renamed2.pendingEdits.length, 2);
    assert.ok(
      renamed2.pendingEdits[1].summary.includes('Updated checklist block "Release checklist"'),
    );

    // User inserts a markdown block at the start of a specific tab
    const withPage = store.upsertBlock(
      "thr_user_blocks",
      {
        block: {
          id: "md_1",
          type: "markdown",
          title: "Notes",
          content: "Hello",
        },
        pageId: "overview",
        position: "start",
      },
      false,
    );
    assert.deepEqual(withPage.pages?.[0].blockIds, ["md_1", "checklist_1"]);

    // User removes the markdown block
    const removed = store.removeBlock("thr_user_blocks", "md_1", false)!;
    assert.equal(removed.blocks.length, 1);
    assert.equal(removed.userMutatedSinceAgentRead, true);
    assert.ok(
      removed.pendingEdits.some((e) =>
        e.summary.includes('Removed markdown block "Notes"'),
      ),
    );

    // User reorders blocks (both top-level and per-page)
    store.upsertBlock(
      "thr_user_blocks",
      {
        block: { id: "md_2", type: "markdown", title: "Second", content: "2" },
        pageId: "overview",
      },
      false,
    );
    const reorderedPage = store.reorderBlocks(
      "thr_user_blocks",
      ["md_2", "checklist_1"],
      "overview",
      false,
    );
    assert.deepEqual(reorderedPage.pages?.[0].blockIds, ["md_2", "checklist_1"]);
    const reorderedAll = store.reorderBlocks(
      "thr_user_blocks",
      ["md_2", "checklist_1"],
      undefined,
      false,
    );
    assert.deepEqual(
      reorderedAll.blocks.map((b) => b.id),
      ["md_2", "checklist_1"],
    );
  });

  it("supports slideshow blocks with embedded child blocks, surgical slide CRUD, interactive mutations, and portable export", async () => {
    const store = createStore();
    let doc = store.setDoc("thr_slides", {
      title: "Architecture Review Deck",
      pages: [{ id: "deck-tab", title: "Deck", blockIds: ["tour"] }],
      blocks: [
        {
          id: "tour",
          type: "slideshow",
          title: "Auth Migration Tour",
          aspect: "16:9",
          slides: [
            {
              id: "s1",
              title: "Overview",
              subtitle: "Why we moved token verification",
              note: "Walk through the latency drop first.",
              blocks: [
                {
                  id: "s1_code",
                  type: "code",
                  path: "src/auth.ts",
                  from: 1,
                  to: 10,
                },
                {
                  id: "s1_img",
                  type: "image",
                  src: "arch.png",
                  width: "half",
                },
              ],
            },
            {
              id: "s2",
              title: "Sign-off",
              blocks: [
                {
                  id: "s2_choices",
                  type: "choices",
                  questions: [
                    {
                      id: "ship",
                      question: "Ready to roll out?",
                      allowOther: true,
                      selectedIds: [],
                      options: [
                        { id: "yes", label: "Ship it", recommended: true },
                        { id: "hold", label: "Hold" },
                      ],
                    },
                  ],
                },
                {
                  id: "s2_checks",
                  type: "checklist",
                  items: [{ id: "c1", title: "Run smoke test", status: "todo" }],
                },
              ],
            },
          ],
        },
      ],
    });

    // Page open-action counts include unanswered choices inside slideshow child blocks
    assert.equal(getPageOpenActionCounts(doc, doc.pages![0]).openChoices, 1);

    // Interactive mutations work on nested child blocks inside slides
    doc = store.updateChoice("thr_slides", "s2_choices", "ship", {
      selectedIds: ["yes"],
    });
    doc = store.toggleChecklistItem("thr_slides", "s2_checks", "c1", "done");
    assert.equal(getPageOpenActionCounts(doc, doc.pages![0]).openChoices, 0);

    // Upserting a child block ID updates it in place inside its slide instead of duplicating top-level
    doc = store.upsertBlock("thr_slides", {
      block: {
        id: "s1_img",
        type: "image",
        src: "arch-v2.png",
        width: "half",
      },
    });
    assert.equal(doc.blocks.length, 1);

    // Surgical slide add / update / reorder / remove
    doc = store.addSlide(
      "thr_slides",
      "tour",
      {
        id: "s1b",
        title: "Benchmarks",
        blocks: [
          {
            id: "s1b_metrics",
            type: "metrics",
            items: [{ label: "p99", value: 12, unit: "ms" }],
          },
        ],
      },
      { afterSlideId: "s1" },
    );
    let deck = doc.blocks[0];
    assert.equal(deck.type, "slideshow");
    assert.deepEqual(
      deck.slides.map((s) => s.id),
      ["s1", "s1b", "s2"],
    );

    doc = store.updateSlide("thr_slides", "tour", "s1b", {
      title: "Latency Benchmarks",
      note: "Measured across 3 regions",
    });
    deck = doc.blocks[0];
    assert.equal(deck.type, "slideshow");
    assert.equal(deck.slides[1].title, "Latency Benchmarks");
    assert.equal(deck.slides[1].note, "Measured across 3 regions");

    doc = store.reorderSlides("thr_slides", "tour", ["s1", "s2", "s1b"]);
    deck = doc.blocks[0];
    assert.equal(deck.type, "slideshow");
    assert.deepEqual(
      deck.slides.map((s) => s.id),
      ["s1", "s2", "s1b"],
    );

    doc = store.removeSlide("thr_slides", "tour", "s1b");
    deck = doc.blocks[0];
    assert.equal(deck.type, "slideshow");
    assert.deepEqual(
      deck.slides.map((s) => s.id),
      ["s1", "s2"],
    );

    // Summary and chat formatting include slideshow and nested selections
    const summary = summarizeDocumentForAgent(doc);
    assert.ok(summary.includes("2 slides (16:9)"));
    assert.ok(summary.includes("Slide 1 (s1) Overview"));

    // Portable export recurses into slide blocks and scopes child annotations
    doc = store.addAnnotation("thr_slides", {
      blockId: "s1_code",
      body: "Check edge cache TTL",
      author: "user",
    });
    const snap = await buildPortableSnapshot(doc, DEFAULT_PREFS, {
      blockId: "tour",
      readSnippet: async (p) => `// inlined ${p}`,
      readImageDataUrl: async (src) => `data:image/png;base64,${src}`,
    });
    assert.equal(snap.doc.annotations.length, 1);
    const exportedDeck = snap.doc.blocks[0];
    assert.equal(exportedDeck.type, "slideshow");
    const exportedCode = exportedDeck.slides[0].blocks[0];
    const exportedImg = exportedDeck.slides[0].blocks[1];
    assert.equal(exportedCode.type, "code");
    assert.equal(exportedCode.content, "// inlined src/auth.ts");
    assert.equal(exportedImg.type, "image");
    assert.equal(exportedImg.src, "data:image/png;base64,arch-v2.png");
  });

  it("preserves manual user task edits across bulk setDoc rewrites and clears only on explicit surgical agent updates", () => {
    const store = createStore();
    store.setDoc("thr_preserve_tasks", {
      title: "Software Factory",
      tasks: [
        { id: "sync-devin-blueprint", title: "Sync Devin blueprint", status: "todo" },
        { id: "push-ecr", title: "Push ECR image", status: "todo" },
        { id: "drop-me", title: "Obsolete step", status: "todo" },
      ],
      blocks: [
        { id: "next-steps", type: "checklist", title: "Next Steps", source: "tasks", items: [] },
      ],
    });

    // User clicks sync-devin-blueprint twice (todo -> in_progress -> done)
    store.updateTask("thr_preserve_tasks", "sync-devin-blueprint", { status: "in_progress" }, false);
    store.updateTask("thr_preserve_tasks", "sync-devin-blueprint", { status: "done" }, false);
    // User clicks push-ecr once (todo -> in_progress)
    store.updateTask("thr_preserve_tasks", "push-ecr", { status: "in_progress" }, false);
    // User adds a manual task and removes an obsolete task
    const added = store.addTask("thr_preserve_tasks", { id: "user-task", title: "Verify prod logs" }, false);
    assert.equal(added.task.id, "user-task");
    store.removeTask("thr_preserve_tasks", "drop-me", false);

    // Agent calls bulk setDoc with stale statuses and without knowing about user-task/drop-me
    const afterSet1 = store.setDoc("thr_preserve_tasks", {
      title: "Software Factory",
      subtitle: "ECR live",
      tasks: [
        { id: "sync-devin-blueprint", title: "Sync Devin blueprint", status: "todo" },
        { id: "push-ecr", title: "Push ECR image", status: "done" },
        { id: "drop-me", title: "Obsolete step", status: "todo" },
      ],
      blocks: [
        { id: "next-steps", type: "checklist", title: "Next Steps", source: "tasks", items: [] },
      ],
    });

    const byId1 = new Map(afterSet1.tasks.map((t) => [t.id, t]));
    assert.equal(byId1.get("sync-devin-blueprint")?.status, "done");
    assert.equal(byId1.get("push-ecr")?.status, "done");
    assert.equal(byId1.get("user-task")?.title, "Verify prod logs");
    assert.equal(byId1.has("drop-me"), false);
    // setDoc must not wipe unread pendingEdits or userMutatedSinceAgentRead
    assert.equal(afterSet1.userMutatedSinceAgentRead, true);
    assert.ok(afterSet1.pendingEdits.length > 0);

    // Even after agent reads (clearing pendingEdits), another stale setDoc still keeps user's done status
    store.markAgentRead("thr_preserve_tasks");
    const afterSet2 = store.setDoc("thr_preserve_tasks", {
      title: "Software Factory",
      subtitle: "All 7 PRs merged",
      tasks: [
        { id: "sync-devin-blueprint", title: "Sync Devin blueprint", status: "todo" },
        { id: "push-ecr", title: "Push ECR image", status: "done" },
      ],
      blocks: [
        { id: "next-steps", type: "checklist", title: "Next Steps", source: "tasks", items: [] },
      ],
    });
    const byId2 = new Map(afterSet2.tasks.map((t) => [t.id, t]));
    assert.equal(byId2.get("sync-devin-blueprint")?.status, "done");
    assert.equal(byId2.get("user-task")?.title, "Verify prod logs");

    // Explicit surgical agent update CAN intentionally reopen a task
    const reopened = store.updateTask(
      "thr_preserve_tasks",
      "sync-devin-blueprint",
      { status: "todo" },
      true,
    );
    assert.equal(
      reopened.tasks.find((t) => t.id === "sync-devin-blueprint")?.status,
      "todo",
    );
  });

  it("preserves manual user edits across all interactive block types on setDoc and upsertBlock", () => {
    const store = createStore();
    const initialBlocks = [
      {
        id: "chk",
        type: "checklist" as const,
        title: "Inline",
        items: [
          { id: "c1", title: "Step 1", status: "todo" as const },
          { id: "c2", title: "Step 2", status: "todo" as const },
        ],
      },
      {
        id: "ch",
        type: "choices" as const,
        title: "Decisions",
        questions: [
          {
            id: "q1",
            question: "Which DB?",
            allowOther: true,
            options: [
              { id: "pg", label: "Postgres" },
              { id: "sqlite", label: "SQLite" },
            ],
            selectedIds: [],
          },
        ],
      },
      {
        id: "dec",
        type: "decision" as const,
        title: "Tradeoffs",
        criteria: [{ id: "speed", label: "Speed", weight: 5 }],
        options: [{ id: "a", name: "Option A", scores: { speed: 9 } }],
      },
      {
        id: "var",
        type: "variants" as const,
        title: "Layouts",
        options: [{ id: "v1", label: "Compact" }],
      },
      {
        id: "inp",
        type: "inputs" as const,
        title: "Params",
        fields: [{ id: "limit", type: "slider" as const, label: "Limit", min: 1, max: 100, defaultValue: 10 }],
      },
      {
        id: "acc",
        type: "acceptance" as const,
        title: "Checks",
        items: [{ id: "a1", criterion: "Tests pass", status: "pending" as const }],
      },
      {
        id: "widget",
        type: "html" as const,
        title: "Widget",
        html: "<div>hi</div>",
      },
      {
        id: "note",
        type: "markdown" as const,
        title: "Notes",
        content: "Original prose",
      },
      {
        id: "tbl",
        type: "table" as const,
        title: "Data",
        columns: [{ key: "k", label: "Key" }],
        rows: [{ k: "old" }],
      },
    ];

    store.setDoc("thr_preserve_blocks", {
      title: "Canvas",
      layout: "<main><block id=\"note\" /></main>",
      blocks: initialBlocks,
    });

    // User edits every block + layout
    store.toggleChecklistItem("thr_preserve_blocks", "chk", "c1", "done", false);
    store.updateChoice("thr_preserve_blocks", "ch", "q1", { selectedIds: ["pg"], otherText: "with pgvector" });
    store.updateDecision("thr_preserve_blocks", "dec", { weights: { speed: 9 }, selectedOptionId: "a" });
    store.selectVariant("thr_preserve_blocks", "var", "v1");
    store.updateInputs("thr_preserve_blocks", "inp", { limit: 42 });
    store.updateAcceptanceStatus("thr_preserve_blocks", "acc", "a1", "passed");
    store.updateHtmlState("thr_preserve_blocks", "widget", { tab: "chart" });
    store.updateMarkdownBlock("thr_preserve_blocks", "note", "User edited prose");
    store.updateTableCell("thr_preserve_blocks", "tbl", 0, "k", "new");
    store.updateLayout("thr_preserve_blocks", "<main><h1>Custom</h1><block id=\"note\" /></main>");

    // Agent calls upsertBlock with stale checklist block
    const afterUpsert = store.upsertBlock("thr_preserve_blocks", {
      block: initialBlocks[0],
    });
    const chkAfterUpsert = afterUpsert.blocks.find((b) => b.id === "chk");
    assert.equal(chkAfterUpsert?.type, "checklist");
    if (chkAfterUpsert?.type === "checklist") {
      assert.equal(chkAfterUpsert.items[0].status, "done");
    }

    // Agent calls full setDoc with all stale blocks and stale layout
    const afterSet = store.setDoc("thr_preserve_blocks", {
      title: "Canvas",
      layout: "<main><block id=\"note\" /></main>",
      blocks: initialBlocks,
    });

    assert.equal(afterSet.layout, "<main><h1>Custom</h1><block id=\"note\" /></main>");
    const getBlock = (id: string) => afterSet.blocks.find((b) => b.id === id);

    const chk = getBlock("chk");
    assert.equal(chk?.type === "checklist" && chk.items[0].status, "done");
    const ch = getBlock("ch");
    assert.deepEqual(ch?.type === "choices" && ch.questions[0].selectedIds, ["pg"]);
    assert.equal(ch?.type === "choices" && ch.questions[0].otherText, "with pgvector");
    const dec = getBlock("dec");
    assert.equal(dec?.type === "decision" && dec.selectedOptionId, "a");
    assert.equal(dec?.type === "decision" && dec.criteria[0].weight, 9);
    const vr = getBlock("var");
    assert.equal(vr?.type === "variants" && vr.selectedId, "v1");
    const inp = getBlock("inp");
    assert.equal(inp?.type === "inputs" && inp.values?.limit, 42);
    const acc = getBlock("acc");
    assert.equal(acc?.type === "acceptance" && acc.items[0].status, "passed");
    const widget = getBlock("widget");
    assert.deepEqual(widget?.type === "html" && widget.state, { tab: "chart" });
    const note = getBlock("note");
    assert.equal(note?.type === "markdown" && note.content, "User edited prose");
    const tbl = getBlock("tbl");
    assert.equal(tbl?.type === "table" && tbl.rows[0].k, "new");
  });

  it("counts only unsent user edits/annotations and clears cleanly on send or agent reply", () => {
    const store = createStore();
    store.setDoc("thr_send_count", {
      title: "Send count test",
      blocks: [{ id: "b1", type: "markdown", content: "Hello" }],
    });

    const d0 = store.get("thr_send_count")!;
    assert.equal(countPendingUserUpdates(d0), 0);

    // Agent comment does NOT count as a pending user update
    const d1 = store.addAnnotation("thr_send_count", {
      blockId: "b1",
      body: "Agent observation",
      author: "agent",
    });
    assert.equal(countPendingUserUpdates(d1), 0);

    // User annotation counts as 1
    const d2 = store.addAnnotation("thr_send_count", {
      blockId: "b1",
      body: "User question",
      author: "user",
    });
    assert.equal(countPendingUserUpdates(d2), 1);
    const userNoteId = d2.annotations.find((a) => a.author === "user")!.id;

    // Agent replying to the user annotation clears its pending state (does NOT count as a user update)
    const d3 = store.replyToAnnotation("thr_send_count", userNoteId, {
      body: "Agent answer",
      author: "agent",
    });
    assert.equal(countPendingUserUpdates(d3), 0);

    // User follow-up reply counts as 1 again
    const d4 = store.replyToAnnotation("thr_send_count", userNoteId, {
      body: "Follow-up from user",
      author: "user",
    });
    assert.equal(countPendingUserUpdates(d4), 1);

    // Clicking Send (clearPendingEdits) resets count to 0 even when pendingEdits is empty
    const d5 = store.clearPendingEdits("thr_send_count")!;
    assert.equal(countPendingUserUpdates(d5), 0);

    // Subsequent agent upsertBlock does NOT resurrect previously sent annotations
    const d6 = store.upsertBlock("thr_send_count", {
      block: { id: "b2", type: "markdown", content: "Updated by agent" },
    });
    assert.equal(countPendingUserUpdates(d6), 0);
  });
});
