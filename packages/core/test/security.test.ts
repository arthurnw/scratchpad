import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { renderExportHtml, type ScratchpadExportSnapshot } from "../src/export.ts";
import { readNoteImageFile } from "../src/media.ts";
import { DEFAULT_PREFS } from "../src/schema.ts";

describe("Core security hardening", () => {
  it("escapes script-breaking sequences and ignores $& replacement patterns in renderExportHtml", () => {
    const template =
      "<!doctype html><html><head><title>Template</title><!--SCRATCHPAD_SNAPSHOT--></head><body></body></html>";
    const snapshot: ScratchpadExportSnapshot = {
      version: 1,
      exportedAt: "2026-01-01T00:00:00.000Z",
      doc: {
        threadId: "t1",
        title: "Title $& </title><script>alert(1)</script>",
        revision: 1,
        blocks: [
          {
            id: "m1",
            type: "markdown",
            content: "Price $& $' </script><script>alert(2)</script>\u2028\u2029",
          },
        ],
        tasks: [],
        annotations: [],
        pendingEdits: [],
        lastAgentReadRevision: 0,
        userMutatedSinceAgentRead: false,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      prefs: DEFAULT_PREFS,
      noteImages: {},
    };

    const html = renderExportHtml(template, snapshot);
    assert.ok(!html.includes("</script><script>alert(2)"));
    assert.ok(!html.includes("</title><script>alert(1)"));
    assert.ok(!html.includes("\u2028"));
    assert.ok(!html.includes("\u2029"));
    assert.ok(!html.includes("<!--SCRATCHPAD_SNAPSHOT-->"));
    // Verify the embedded JSON still parses back to the exact payload
    const match = html.match(
      /<script id="__SCRATCHPAD_SNAPSHOT__" type="application\/json">([\s\S]*?)<\/script>/,
    );
    assert.ok(match);
    const parsed = JSON.parse(match[1]) as ScratchpadExportSnapshot;
    assert.equal(parsed.doc.title, snapshot.doc.title);
    assert.equal(
      (parsed.doc.blocks[0] as { content: string }).content,
      (snapshot.doc.blocks[0] as { content: string }).content,
    );
  });

  it("blocks symlink escapes and null bytes in readNoteImageFile", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-media-sec-"));
    try {
      const outside = path.join(tmp, "secret.png");
      fs.writeFileSync(outside, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      const baseDir = path.join(tmp, "data");
      const imgDir = path.join(baseDir, "note-images", "t1");
      fs.mkdirSync(imgDir, { recursive: true });
      fs.symlinkSync(outside, path.join(imgDir, "escape.png"));

      assert.equal(readNoteImageFile(baseDir, "note-images/t1/escape.png"), null);
      assert.equal(readNoteImageFile(baseDir, "note-images/t1/escape.png\0.png"), null);
      assert.equal(readNoteImageFile(baseDir, "note-images/../../secret.png"), null);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
