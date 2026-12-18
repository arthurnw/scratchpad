import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolveMcpSessionId } from "../src/caller.ts";
import {
  createHttpApp,
  createStandaloneContext,
  ensureHttpServer,
} from "../src/server.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(here, "../src/cli.ts");

function runCli(args: string[], env: Record<string, string>, input?: string): string {
  return execFileSync(process.execPath, [cliPath, ...args], {
    encoding: "utf8",
    input,
    env: { ...process.env, ...env },
  });
}

describe("Scratchpad CLI ergonomics", () => {
  it("supports --help at every noun level and full surgical CRUD with -q, --json, and stdin", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-cli-test-"));
    const env = {
      XDG_DATA_HOME: path.join(tmp, "data"),
      XDG_CONFIG_HOME: path.join(tmp, "config"),
      SCRATCHPAD_SESSION: "ergo-test",
    };

    try {
      // Help at root and noun levels exits 0
      for (const helpArgs of [
        ["--help"],
        ["session", "--help"],
        ["block", "--help"],
        ["task", "--help"],
        ["note", "--help"],
        ["layout", "--help"],
        ["prefs", "--help"],
        ["export", "--help"],
      ]) {
        const out = runCli(helpArgs, env);
        assert.ok(out.includes("Usage:"));
      }

      // Set doc via stdin (--file -)
      const docPayload = JSON.stringify({
        title: "CLI Ergonomics Test",
        layout: "<p>Intro</p><block id='kb' />",
        blocks: [{ id: "kb", type: "board", source: "tasks", columns: [] }],
      });
      runCli(["set", "--file", "-"], env, docPayload);

      // Canonical task CRUD + -q piping + --json
      const t1 = runCli(
        ["task", "add", "First task", "--tag", "cli", "--priority", "high", "-q"],
        env,
      ).trim();
      const t2 = runCli(
        ["task", "add", "Second task", "--status", "in_progress", "-q"],
        env,
      ).trim();
      assert.ok(t1.startsWith("task_"));
      assert.ok(t2.startsWith("task_"));

      const filtered = JSON.parse(
        runCli(["task", "ls", "--status", "in_progress", "--json"], env),
      );
      assert.equal(filtered.length, 1);
      assert.equal(filtered[0].id, t2);

      runCli(["task", "done", t1], env);
      const gotT1 = JSON.parse(runCli(["task", "get", t1, "--json"], env));
      assert.equal(gotT1.status, "done");

      // Block surgical read/write
      const blockIds = runCli(["block", "ls", "-q"], env).trim().split("\n");
      assert.deepEqual(blockIds, ["kb"]);
      runCli(
        ["block", "set", "kpi", "--file", "-"],
        env,
        JSON.stringify({ type: "metrics", items: [{ label: "Tests", value: 11 }] }),
      );
      const kpi = JSON.parse(runCli(["block", "get", "kpi", "--json"], env));
      assert.equal(kpi.type, "metrics");

      // Checklist item status via CLI (`block check`) across all 4 states
      runCli(
        ["block", "set", "steps", "--file", "-"],
        env,
        JSON.stringify({
          type: "checklist",
          items: [{ id: "s1", title: "Verify build", status: "todo" }],
        }),
      );
      for (const nextStatus of ["in_progress", "blocked", "done", "todo"] as const) {
        const updatedItem = JSON.parse(
          runCli(["block", "check", "steps", "s1", "--status", nextStatus, "--json"], env),
        );
        assert.equal(updatedItem.status, nextStatus);
      }

      // Note thread lifecycle
      const noteId = runCli(
        ["note", "add", "Check layout spacing", "--quote", "Intro", "-q"],
        env,
      ).trim();
      const editedNote = JSON.parse(
        runCli(["note", "edit", noteId, "Check header spacing", "--json"], env),
      );
      assert.equal(editedNote.body, "Check header spacing");
      assert.ok(editedNote.updatedAt);
      runCli(["note", "reply", noteId, "Looks clean now", "--resolve"], env);
      const noteBeforeReplyEdit = JSON.parse(
        runCli(["note", "get", noteId, "--json"], env),
      );
      assert.equal(noteBeforeReplyEdit.resolved, true);
      assert.equal(noteBeforeReplyEdit.replies.length, 1);
      const replyId = noteBeforeReplyEdit.replies[0].id;
      const note = JSON.parse(
        runCli(
          ["note", "edit", noteId, "Confirmed clean now", "--reply", replyId, "--json"],
          env,
        ),
      );
      assert.equal(note.replies[0].body, "Confirmed clean now");
      assert.ok(note.replies[0].updatedAt);

      // Prefs read/write (~/.config/scratchpad/prefs.json)
      const prefs = JSON.parse(
        runCli(
          ["prefs", "set", "--theme", "midnight", "--scale", "1.1", "--json"],
          env,
        ),
      );
      assert.equal(prefs.theme, "midnight");
      assert.equal(prefs.fonts.scale, 1.1);

      // Self-contained HTML export via CLI
      const outHtmlPath = path.join(tmp, "exported.html");
      runCli(["export", "-f", outHtmlPath], env);
      const html = fs.readFileSync(outHtmlPath, "utf8");
      assert.ok(html.includes('id="__SCRATCHPAD_SNAPSHOT__"'));
      assert.ok(html.includes("CLI Ergonomics Test"));

      // Revision history & restore
      const revs = JSON.parse(runCli(["history", "ls", "--json"], env));
      assert.ok(revs.length >= 3);
      runCli(["history", "restore", String(revs[revs.length - 1].revision)], env);

      // Cross-session metadata & permission flow via CLI
      const ownerEnv = { ...env, SCRATCHPAD_CALLER: "claude:owner" };
      const otherEnv = { ...env, SCRATCHPAD_CALLER: "bb:other" };
      runCli(
        ["set", "-s", "owned-cli", "--file", "-"],
        ownerEnv,
        JSON.stringify({
          title: "Owned CLI Canvas",
          blocks: [{ id: "b1", type: "markdown", content: "initial" }],
        }),
      );
      runCli(["session", "meta", "owned-cli", "--tag", "demo"], ownerEnv);
      const listed = JSON.parse(
        runCli(["session", "ls", "--tag", "demo", "--search", "initial", "--json"], otherEnv),
      );
      assert.equal(listed.length, 1);
      assert.equal(listed[0].id, "owned-cli");
      assert.equal(listed[0].owner, "claude:owner");
      assert.equal(listed[0].accessMode, "read-only");

      // Other caller can read, cannot write
      assert.ok(runCli(["session", "show", "owned-cli"], otherEnv).includes("Owned CLI Canvas"));
      assert.throws(() =>
        runCli(
          ["block", "set", "b1", "-s", "owned-cli", "--data", JSON.stringify({ type: "markdown", content: "nope" })],
          otherEnv,
        ),
      );

      // Request -> approve -> write succeeds
      const reqId = runCli(
        ["session", "request", "owned-cli", "--access", "write", "--reason", "Update block", "-q"],
        otherEnv,
      ).trim();
      assert.ok(reqId.startsWith("req_"));
      runCli(["session", "approve", reqId, "-s", "owned-cli"], ownerEnv);
      runCli(
        ["block", "set", "b1", "-s", "owned-cli", "--data", JSON.stringify({ type: "markdown", content: "updated" })],
        otherEnv,
      );
      const updatedBlock = JSON.parse(
        runCli(["block", "get", "b1", "-s", "owned-cli", "--json"], otherEnv),
      );
      assert.equal(updatedBlock.content, "updated");

      // Private mode blocks read for revoked caller
      runCli(["session", "revoke", "owned-cli", "--to", "bb:other"], ownerEnv);
      runCli(["session", "mode", "private", "-s", "owned-cli"], ownerEnv);
      assert.throws(() => runCli(["session", "show", "owned-cli"], otherEnv));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Scratchpad HTTP REST API", () => {
  it("supports surgical block, task, annotation, prefs, and HTML export endpoints", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-api-test-"));
    const prevConfig = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = path.join(tmp, "config");

    try {
      const ctx = createStandaloneContext({
        dataDir: path.join(tmp, "data"),
        workspaceRoot: tmp,
      });
      const app = createHttpApp(ctx);

      // Set doc
      const setRes = await app.request("/api/doc/s1/set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "API Test",
          blocks: [{ id: "m1", type: "markdown", content: "Hello" }],
        }),
      });
      assert.equal(setRes.status, 200);

      // Surgical block get & put
      const bGet = await app.request("/api/doc/s1/blocks/m1");
      assert.equal(bGet.status, 200);
      assert.equal((await bGet.json()).content, "Hello");

      // User-sourced block insert and delete record pending edits
      const bUserPut = await app.request(
        "/api/doc/s1/blocks/cl_user?source=user",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "checklist",
            title: "My Checklist",
            items: [],
          }),
        },
      );
      assert.equal(bUserPut.status, 200);
      const userPutDoc = await bUserPut.json();
      assert.equal(userPutDoc.userMutatedSinceAgentRead, true);
      assert.ok(
        userPutDoc.pendingEdits.some((e: { summary: string }) =>
          e.summary.includes('Added checklist block "My Checklist"'),
        ),
      );

      const bUserDel = await app.request(
        "/api/doc/s1/blocks/cl_user?source=user",
        { method: "DELETE" },
      );
      assert.equal(bUserDel.status, 200);
      const userDelDoc = await bUserDel.json();
      assert.equal(
        userDelDoc.blocks.some((b: { id: string }) => b.id === "cl_user"),
        false,
      );
      assert.ok(
        userDelDoc.pendingEdits.some((e: { summary: string }) =>
          e.summary.includes('Removed checklist block "My Checklist"'),
        ),
      );

      // Reorder blocks via HTTP API
      await app.request("/api/doc/s1/blocks/m2?source=user", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "markdown", content: "Second" }),
      });
      const bReorder = await app.request("/api/doc/s1/blocks/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blockIds: ["m2", "m1"] }),
      });
      assert.equal(bReorder.status, 200);
      const reorderedDoc = await bReorder.json();
      assert.deepEqual(
        reorderedDoc.blocks.map((b: { id: string }) => b.id),
        ["m2", "m1"],
      );
      await app.request("/api/doc/s1/blocks/m2?source=user", {
        method: "DELETE",
      });

      // Task add + patch + filter
      const tAdd = await app.request("/api/doc/s1/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "t1", title: "Ship API", tag: "backend" }),
      });
      assert.equal(tAdd.status, 200);

      const tPatch = await app.request("/api/doc/s1/tasks/t1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "done" }),
      });
      assert.equal(tPatch.status, 200);

      const tList = await app.request("/api/doc/s1/tasks?status=done&tag=backend");
      const tasks = await tList.json();
      assert.equal(tasks.length, 1);
      assert.equal(tasks[0].id, "t1");

      // Annotation add + patch + reply + reply patch
      const nAdd = await app.request("/api/doc/s1/annotations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blockId: "m1", body: "Initial comment" }),
      });
      assert.equal(nAdd.status, 200);
      const nDoc = await nAdd.json();
      const apiNoteId = nDoc.annotations[0].id;

      const nPatch = await app.request(`/api/doc/s1/annotations/${apiNoteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Edited comment" }),
      });
      assert.equal(nPatch.status, 200);
      const nPatchedDoc = await nPatch.json();
      assert.equal(nPatchedDoc.annotations[0].body, "Edited comment");
      assert.ok(nPatchedDoc.annotations[0].updatedAt);

      const rAdd = await app.request(`/api/doc/s1/annotations/${apiNoteId}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Initial reply" }),
      });
      assert.equal(rAdd.status, 200);
      const rDoc = await rAdd.json();
      const apiReplyId = rDoc.annotations[0].replies[0].id;

      const rPatch = await app.request(
        `/api/doc/s1/annotations/${apiNoteId}/replies/${apiReplyId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: "Edited reply" }),
        },
      );
      assert.equal(rPatch.status, 200);
      const rPatchedDoc = await rPatch.json();
      assert.equal(rPatchedDoc.annotations[0].replies[0].body, "Edited reply");
      assert.ok(rPatchedDoc.annotations[0].replies[0].updatedAt);

      const missingPatch = await app.request("/api/doc/s1/annotations/does-not-exist", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "x" }),
      });
      assert.equal(missingPatch.status, 404);

      // Export HTML endpoint
      const expRes = await app.request("/api/doc/s1/export");
      assert.equal(expRes.status, 200);
      assert.ok(expRes.headers.get("content-type")?.includes("text/html"));
      const html = await expRes.text();
      assert.ok(html.includes('id="__SCRATCHPAD_SNAPSHOT__"'));
      assert.ok(html.includes("Ship API"));

      // Sessions list with metadata & search
      const sessRes = await app.request("/api/sessions?q=Ship%20API");
      const sessions = await sessRes.json();
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].id, "s1");
      assert.equal(sessions[0].accessMode, "read-only");

      // Cross-session permissions over HTTP
      const ownedSet = await app.request("/api/doc/owned/set", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Scratchpad-Caller": "agent-a",
          "X-Scratchpad-Agent": "claude-code",
        },
        body: JSON.stringify({
          title: "Owned Canvas",
          blocks: [{ id: "m1", type: "markdown", content: "v1" }],
        }),
      });
      assert.equal(ownedSet.status, 200);

      // Non-owner can read in default read-only mode
      const otherRead = await app.request("/api/doc/owned", {
        headers: { "X-Scratchpad-Caller": "agent-b" },
      });
      assert.equal(otherRead.status, 200);

      // Non-owner is blocked from writing in read-only mode
      const otherWrite = await app.request("/api/doc/owned/blocks/m1", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Scratchpad-Caller": "agent-b",
        },
        body: JSON.stringify({ type: "markdown", content: "hijack" }),
      });
      assert.equal(otherWrite.status, 403);
      const errBody = await otherWrite.json();
      assert.equal(errBody.code, "ACCESS_DENIED");

      // Request access -> approve as human -> now agent-b can write
      const reqRes = await app.request("/api/sessions/owned/access-requests", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Scratchpad-Caller": "agent-b",
        },
        body: JSON.stringify({ access: "write", reason: "Fix diagram" }),
      });
      assert.equal(reqRes.status, 200);
      const createdReq = await reqRes.json();

      const approveRes = await app.request(
        `/api/sessions/owned/access-requests/${createdReq.id}/approve`,
        {
          method: "POST",
          headers: { "X-Scratchpad-Role": "user" },
        },
      );
      assert.equal(approveRes.status, 200);

      const otherWriteAfter = await app.request("/api/doc/owned/blocks/m1", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Scratchpad-Caller": "agent-b",
        },
        body: JSON.stringify({ type: "markdown", content: "v2" }),
      });
      assert.equal(otherWriteAfter.status, 200);

      // Security headers present
      assert.equal(sessRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(sessRes.headers.get("x-frame-options"), "SAMEORIGIN");
      assert.equal(sessRes.headers.get("referrer-policy"), "no-referrer");

      // DNS rebinding protection rejects non-loopback Host header
      const badHost = await app.request("/api/sessions", {
        headers: { Host: "evil.example.com:4319" },
      });
      assert.equal(badHost.status, 403);

      // Cross-origin & cross-site CSRF protection
      const badOrigin = await app.request("/api/doc/s1/clear", {
        method: "POST",
        headers: { Origin: "https://evil.example.com" },
      });
      assert.equal(badOrigin.status, 403);

      const badFetchSite = await app.request("/api/doc/s1/clear", {
        method: "POST",
        headers: { "Sec-Fetch-Site": "cross-site" },
      });
      assert.equal(badFetchSite.status, 403);

      // Validation errors return 400 (not 500 with stack trace)
      const invalidPayload = await app.request("/api/doc/s1/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "" }),
      });
      assert.equal(invalidPayload.status, 400);

      // /api/snippet rejects directories and paths outside workspace
      const dirSnippet = await app.request(`/api/snippet?path=${encodeURIComponent(tmp)}`);
      assert.equal(dirSnippet.status, 404);

      const escapeSnippet = await app.request("/api/snippet?path=/etc/passwd");
      assert.equal(escapeSnippet.status, 404);

      ctx.db.close();
    } finally {
      if (prevConfig === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = prevConfig;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Scratchpad MCP Server (stdio)", () => {
  it("exposes all 14 tools and executes a full canvas + canonical task + annotation reply + session list round-trip", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-mcp-test-"));
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliPath, "mcp", "--port", "49321", "--session", "mcp-e2e", "--no-daemon"],
      env: {
        ...process.env,
        XDG_DATA_HOME: path.join(tmp, "data"),
        XDG_CONFIG_HOME: path.join(tmp, "config"),
      },
    });
    const client = new Client({ name: "test-client", version: "0.1.0" });

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      assert.deepEqual(names, [
        "scratchpad_checklist_status",
        "scratchpad_comment",
        "scratchpad_read",
        "scratchpad_remove_block",
        "scratchpad_reply",
        "scratchpad_resolve_annotation",
        "scratchpad_session_access",
        "scratchpad_session_list",
        "scratchpad_set",
        "scratchpad_task_add",
        "scratchpad_task_list",
        "scratchpad_task_remove",
        "scratchpad_task_update",
        "scratchpad_upsert_block",
      ]);

      await client.callTool({
        name: "scratchpad_set",
        arguments: {
          title: "MCP Round-Trip",
          blocks: [
            { id: "board", type: "board", source: "tasks", columns: [] },
            {
              id: "checks",
              type: "checklist",
              items: [{ id: "c1", title: "Ship checklist cycling", status: "todo" }],
            },
          ],
        },
      });

      const statusRes = await client.callTool({
        name: "scratchpad_checklist_status",
        arguments: { blockId: "checks", itemId: "c1", status: "in_progress" },
      });
      assert.ok(JSON.stringify(statusRes).includes("[in_progress]"));

      const addRes = await client.callTool({
        name: "scratchpad_task_add",
        arguments: { id: "t-mcp", title: "Verify MCP", priority: "high" },
      });
      assert.ok(JSON.stringify(addRes).includes("t-mcp"));

      await client.callTool({
        name: "scratchpad_task_update",
        arguments: { taskId: "t-mcp", status: "done" },
      });

      const listRes = await client.callTool({
        name: "scratchpad_task_list",
        arguments: { status: ["done"] },
      });
      assert.ok(JSON.stringify(listRes).includes("Verify MCP"));

      const readRes = await client.callTool({
        name: "scratchpad_read",
        arguments: {},
      });
      assert.ok(JSON.stringify(readRes).includes("Canonical Tasks (1/1 done)"));

      // Add a comment, reply without resolving, then reply and resolve
      const commentRes = await client.callTool({
        name: "scratchpad_comment",
        arguments: { blockId: "board", body: "Initial question?" },
      });
      const commentText = (commentRes.content as Array<{ text: string }>)[0].text;
      const noteIdMatch = commentText.match(/note_[a-f0-9]+/);
      assert.ok(noteIdMatch, `expected note id in: ${commentText}`);
      const noteId = noteIdMatch[0];

      const replyRes = await client.callTool({
        name: "scratchpad_reply",
        arguments: { annotationId: noteId, body: "Working on it." },
      });
      assert.equal(replyRes.isError, undefined);
      assert.ok(JSON.stringify(replyRes).includes(`Replied to ${noteId}`));

      const readOpen = await client.callTool({
        name: "scratchpad_read",
        arguments: { includeRawJson: true },
      });
      const readOpenText = (readOpen.content as Array<{ text: string }>)[0].text;
      assert.ok(readOpenText.includes("Working on it."));
      assert.ok(readOpenText.includes("Unresolved annotations (1)"));

      const resolveReplyRes = await client.callTool({
        name: "scratchpad_reply",
        arguments: { annotationId: noteId, body: "Done!", resolve: true },
      });
      assert.ok(JSON.stringify(resolveReplyRes).includes("and resolved it"));

      const readResolved = await client.callTool({
        name: "scratchpad_read",
        arguments: {},
      });
      assert.ok(JSON.stringify(readResolved).includes("Unresolved annotations (0)"));
      assert.ok(JSON.stringify(readResolved).includes("Resolved annotations (1)"));

      const missingReply = await client.callTool({
        name: "scratchpad_reply",
        arguments: { annotationId: "note_missing", body: "Hello?" },
      });
      assert.equal(missingReply.isError, true);

      const sessListRes = await client.callTool({
        name: "scratchpad_session_list",
        arguments: {},
      });
      const sessListText = (sessListRes.content as Array<{ text: string }>)[0].text;
      const sessList = JSON.parse(sessListText);
      assert.equal(sessList.length, 1);
      assert.equal(sessList[0].id, "mcp-e2e");
      assert.equal(sessList[0].accessMode, "read-only");

      // Simulate a user choice pick while the agent continues calling write tools:
      // write tools must surface the unread user edit without clearing it,
      // and scratchpad_read must include "Manual user edits since last read" and then clear it.
      await client.callTool({
        name: "scratchpad_upsert_block",
        arguments: {
          block: {
            id: "open-q",
            type: "choices",
            title: "Open questions",
            questions: [
              {
                id: "q1",
                question: "File a Linear issue?",
                options: [
                  { id: "file", label: "File a Linear issue" },
                  { id: "skip", label: "Skip" },
                ],
                selectedIds: [],
              },
            ],
          },
        },
      });
      const ctx = createStandaloneContext({
        dataDir: path.join(tmp, "data", "scratchpad"),
      });
      ctx.store.updateChoice("mcp-e2e", "open-q", "q1", {
        selectedIds: ["file"],
      });
      ctx.db.close();

      // Agent calls a write tool without having called scratchpad_read yet
      const taskUpdateRes = await client.callTool({
        name: "scratchpad_task_update",
        arguments: { taskId: "t-mcp", detail: "Still working" },
      });
      const taskUpdateText = (taskUpdateRes.content as Array<{ text: string }>)[0].text;
      assert.ok(
        taskUpdateText.includes('Picked "File a Linear issue"'),
        `expected pending user edit in write tool output, got: ${taskUpdateText}`,
      );

      // First scratchpad_read must show the manual user edit section, then clear it
      const firstRead = await client.callTool({
        name: "scratchpad_read",
        arguments: {},
      });
      const firstReadText = (firstRead.content as Array<{ text: string }>)[0].text;
      assert.ok(
        firstReadText.includes("## Manual user edits since last read (1)"),
        `expected manual edits section in scratchpad_read, got: ${firstReadText}`,
      );
      assert.ok(firstReadText.includes('Picked "File a Linear issue"'));

      // Subsequent write tool no longer repeats the cleared edit
      const secondTaskUpdateRes = await client.callTool({
        name: "scratchpad_task_update",
        arguments: { taskId: "t-mcp", detail: "Done reading" },
      });
      const secondTaskUpdateText = (secondTaskUpdateRes.content as Array<{ text: string }>)[0].text;
      assert.ok(!secondTaskUpdateText.includes('Picked "File a Linear issue"'));
    } finally {
      await client.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports multiple parallel MCP agents on the same port with isolated sessions, shared persistent daemon, and live SSE updates", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-parallel-mcp-"));
    const port = 49322;
    const baseEnv = {
      ...process.env,
      XDG_DATA_HOME: path.join(tmp, "data"),
      XDG_CONFIG_HOME: path.join(tmp, "config"),
      // Clear host session env vars to simulate two terminals with no session ID
      SCRATCHPAD_SESSION: "",
      BB_THREAD_ID: "",
      CLAUDE_SESSION_ID: "",
      CODEX_THREAD_ID: "",
      PI_SESSION_ID: "",
      CLAUDECODE: "1",
    };

    const transport1 = new StdioClientTransport({
      command: process.execPath,
      args: [cliPath, "mcp", "--port", String(port)],
      env: baseEnv,
    });
    const transport2 = new StdioClientTransport({
      command: process.execPath,
      args: [cliPath, "mcp", "--port", String(port)],
      env: baseEnv,
    });
    const client1 = new Client({ name: "agent-1", version: "0.1.0" });
    const client2 = new Client({ name: "agent-2", version: "0.1.0" });

    try {
      // Connect both MCP agents concurrently on the same port
      await Promise.all([client1.connect(transport1), client2.connect(transport2)]);

      const res1 = await client1.callTool({
        name: "scratchpad_set",
        arguments: {
          title: "Agent One Canvas",
          blocks: [{ id: "m1", type: "markdown", content: "from agent 1" }],
        },
      });
      const res2 = await client2.callTool({
        name: "scratchpad_set",
        arguments: {
          title: "Agent Two Canvas",
          blocks: [{ id: "m1", type: "markdown", content: "from agent 2" }],
        },
      });

      const text1 = (res1.content as Array<{ text: string }>)[0].text;
      const text2 = (res2.content as Array<{ text: string }>)[0].text;
      const url1 = text1.match(/http:\/\/127\.0\.0\.1:\d+\/\?session=[^\s]+/)?.[0];
      const url2 = text2.match(/http:\/\/127\.0\.0\.1:\d+\/\?session=[^\s]+/)?.[0];
      assert.ok(url1, `Expected URL in agent 1 output: ${text1}`);
      assert.ok(url2, `Expected URL in agent 2 output: ${text2}`);
      assert.ok(url1.startsWith(`http://127.0.0.1:${port}/?session=`));
      assert.ok(url2.startsWith(`http://127.0.0.1:${port}/?session=`));

      const sid1 = new URL(url1).searchParams.get("session")!;
      const sid2 = new URL(url2).searchParams.get("session")!;
      assert.notEqual(sid1, sid2, "Parallel agents must get distinct default session IDs");
      assert.notEqual(sid1, "default");
      assert.notEqual(sid2, "default");

      // Neither agent can overwrite the other's default read-only session
      const crossWrite = await client2.callTool({
        name: "scratchpad_upsert_block",
        arguments: {
          sessionId: sid1,
          block: { id: "m1", type: "markdown", content: "hijack" },
        },
      });
      assert.equal(crossWrite.isError, true);

      // Closing Agent 1 must NOT kill the shared HTTP server
      await client1.close();
      const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(healthRes.status, 200);

      // Both sessions remain served over HTTP
      const doc1Res = await fetch(`http://127.0.0.1:${port}/api/doc/${encodeURIComponent(sid1)}`, {
        headers: { "X-Scratchpad-Role": "user" },
      });
      const doc2Res = await fetch(`http://127.0.0.1:${port}/api/doc/${encodeURIComponent(sid2)}`, {
        headers: { "X-Scratchpad-Role": "user" },
      });
      assert.equal((await doc1Res.json()).title, "Agent One Canvas");
      assert.equal((await doc2Res.json()).title, "Agent Two Canvas");

      // Cross-process SSE live update: listen on daemon's /api/events while Agent 2 mutates
      const sseController = new AbortController();
      const sseRes = await fetch(
        `http://127.0.0.1:${port}/api/events?sessionId=${encodeURIComponent(sid2)}`,
        { signal: sseController.signal },
      );
      assert.equal(sseRes.status, 200);
      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();

      const updatePromise = (async () => {
        let buf = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          if (buf.includes("event: update") && buf.includes(sid2)) {
            return buf;
          }
        }
        return buf;
      })();

      await client2.callTool({
        name: "scratchpad_upsert_block",
        arguments: {
          block: { id: "m2", type: "markdown", content: "live update from agent 2" },
        },
      });

      const ssePayload = await Promise.race([
        updatePromise,
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error("Timed out waiting for cross-process SSE update")), 3000),
        ),
      ]);
      sseController.abort();
      assert.ok(ssePayload.includes(sid2));

      // `scratchpad serve status` and `scratchpad serve stop` manage the daemon
      const statusOut = JSON.parse(
        runCli(["serve", "status", "--port", String(port), "--json"], baseEnv),
      );
      assert.equal(statusOut.running, true);
      assert.equal(statusOut.port, port);

      runCli(["serve", "stop", "--port", String(port)], baseEnv);
      await new Promise((r) => setTimeout(r, 150));
      const afterStop = JSON.parse(
        runCli(["serve", "status", "--port", String(port), "--json"], baseEnv),
      );
      assert.equal(afterStop.running, false);
    } finally {
      await client1.close().catch(() => {});
      await client2.close().catch(() => {});
      try {
        runCli(["serve", "stop", "--port", String(port)], baseEnv);
      } catch {
        // ignore if already stopped
      }
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("resolves deterministic host session IDs and falls back to an ephemeral port when another app holds the requested port", async () => {
    const pinned = resolveMcpSessionId({ explicitSessionId: "my-pin", env: {} });
    assert.deepEqual(pinned, { sessionId: "my-pin", generated: false });

    const claude = resolveMcpSessionId({
      env: { CLAUDE_SESSION_ID: "abc-123" },
    });
    assert.deepEqual(claude, { sessionId: "claude-abc-123", generated: false });

    const gen1 = resolveMcpSessionId({ workspaceRoot: "/tmp/my-app", env: {} });
    const gen2 = resolveMcpSessionId({ workspaceRoot: "/tmp/my-app", env: {} });
    assert.equal(gen1.generated, true);
    assert.ok(gen1.sessionId.startsWith("my-app-"));
    assert.notEqual(gen1.sessionId, gen2.sessionId);

    // Occupy a port with a non-Scratchpad HTTP server
    const blocker = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("not scratchpad");
    });
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", () => resolve()));
    const blockedPort = (blocker.address() as { port: number }).port;

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-port-fallback-"));
    const ctx = createStandaloneContext({ dataDir: path.join(tmp, "data"), workspaceRoot: tmp });
    try {
      const srv = await ensureHttpServer(ctx, { port: blockedPort, daemon: false });
      assert.equal(srv.mode, "in-process");
      assert.notEqual(srv.port, blockedPort);
      const health = await fetch(`${srv.url}/api/health`);
      assert.equal(health.status, 200);
      await srv.close?.();
    } finally {
      ctx.db.close();
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("serves /favicon.svg with image/svg+xml content type and links it from index.html", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-favicon-"));
    const ctx = createStandaloneContext({ dataDir: path.join(tmp, "data"), workspaceRoot: tmp });
    try {
      const app = createHttpApp(ctx);
      const htmlRes = await app.request("/");
      assert.equal(htmlRes.status, 200);
      assert.ok((await htmlRes.text()).includes('href="/favicon.svg"'));

      const iconRes = await app.request("/favicon.svg");
      assert.equal(iconRes.status, 200);
      assert.equal(iconRes.headers.get("content-type"), "image/svg+xml");
      const svg = await iconRes.text();
      assert.ok(svg.includes("<svg") && svg.includes("</svg>"));
    } finally {
      ctx.db.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports choices blocks via HTTP POST /api/doc/:id/choice and CLI `block pick`", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-choices-"));
    const env = {
      XDG_DATA_HOME: path.join(tmp, "data"),
      XDG_CONFIG_HOME: path.join(tmp, "config"),
      SCRATCHPAD_SESSION: "choices-test",
      SCRATCHPAD_CALLER: "test:owner",
    };
    const ctx = createStandaloneContext({
      dataDir: path.join(tmp, "data", "scratchpad"),
      workspaceRoot: tmp,
    });
    try {
      const choicesBlock = {
        id: "open-decisions",
        type: "choices",
        title: "Needs you",
        questions: [
          {
            id: "merge-rely",
            question: "Merge #8301 then #8299 now?",
            options: [
              { id: "yes", label: "Yes, merge now", recommended: true },
              { id: "wait", label: "Wait for stack" },
            ],
          },
          {
            id: "targets",
            question: "Which views to redeploy?",
            multiSelect: true,
            options: [
              { id: "ecom", label: "ecom_ai" },
              { id: "reg", label: "registries_ai" },
            ],
          },
        ],
      };

      // Upsert via CLI
      runCli(
        ["block", "set", "open-decisions", "--file", "-"],
        env,
        JSON.stringify(choicesBlock),
      );

      // Pick via CLI (single-select)
      const pickedCli = JSON.parse(
        runCli(
          ["block", "pick", "open-decisions", "merge-rely", "--option", "yes", "--json"],
          env,
        ),
      );
      assert.deepEqual(pickedCli.selectedIds, ["yes"]);

      // Pick via CLI (multi-select + other)
      const pickedMultiCli = JSON.parse(
        runCli(
          [
            "block",
            "pick",
            "open-decisions",
            "targets",
            "--option",
            "ecom",
            "--option",
            "reg",
            "--other",
            "registries",
            "--json",
          ],
          env,
        ),
      );
      assert.deepEqual(pickedMultiCli.selectedIds, ["ecom", "reg"]);
      assert.equal(pickedMultiCli.otherText, "registries");

      // Pick via HTTP API
      const app = createHttpApp(ctx);
      const httpRes = await app.request("/api/doc/choices-test/choice", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Scratchpad-Caller": "test:owner",
        },
        body: JSON.stringify({
          blockId: "open-decisions",
          questionId: "merge-rely",
          selectedIds: ["wait"],
        }),
      });
      assert.equal(httpRes.status, 200);
      const updatedDoc = (await httpRes.json()) as {
        blocks: Array<{ type: string; questions?: Array<{ id: string; selectedIds: string[] }> }>;
      };
      const block = updatedDoc.blocks.find((b) => b.type === "choices");
      assert.deepEqual(
        block?.questions?.find((q) => q.id === "merge-rely")?.selectedIds,
        ["wait"],
      );

      // Clear via CLI
      const cleared = JSON.parse(
        runCli(
          ["block", "pick", "open-decisions", "merge-rely", "--clear", "--json"],
          env,
        ),
      );
      assert.deepEqual(cleared.selectedIds, []);
      assert.equal(cleared.otherText, undefined);
    } finally {
      ctx.db.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports slideshow blocks and surgical slide CRUD via CLI `slide` and HTTP `/slides` endpoints", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-slides-"));
    const env = {
      XDG_DATA_HOME: path.join(tmp, "data"),
      XDG_CONFIG_HOME: path.join(tmp, "config"),
      SCRATCHPAD_SESSION: "slides-test",
      SCRATCHPAD_CALLER: "test:owner",
    };
    const ctx = createStandaloneContext({
      dataDir: path.join(tmp, "data", "scratchpad"),
      workspaceRoot: tmp,
    });
    try {
      const slideshow = {
        id: "deck",
        type: "slideshow",
        title: "Guided Review",
        slides: [
          {
            id: "intro",
            title: "Context",
            note: "Start here",
            blocks: [
              { id: "intro_md", type: "markdown", content: "Hello world" },
            ],
          },
        ],
      };

      runCli(["block", "set", "deck", "--file", "-"], env, JSON.stringify(slideshow));

      // CLI slide add + ls -q + get + update
      runCli(
        [
          "slide",
          "add",
          "deck",
          "--data",
          JSON.stringify({ id: "wrap", title: "Wrap-up", blocks: [] }),
        ],
        env,
      );
      const ids = runCli(["slide", "ls", "deck", "-q"], env).trim().split("\n");
      assert.deepEqual(ids, ["intro", "wrap"]);

      const updatedSlide = JSON.parse(
        runCli(
          [
            "slide",
            "update",
            "deck",
            "wrap",
            "--title",
            "Next Steps",
            "--note",
            "Ship on Friday",
            "--json",
          ],
          env,
        ),
      );
      assert.equal(updatedSlide.title, "Next Steps");
      assert.equal(updatedSlide.note, "Ship on Friday");

      // HTTP slide endpoints
      const app = createHttpApp(ctx);
      const listRes = await app.request("/api/doc/slides-test/blocks/deck/slides", {
        headers: { "X-Scratchpad-Caller": "test:owner" },
      });
      assert.equal(listRes.status, 200);
      const slides = (await listRes.json()) as Array<{ id: string; title: string }>;
      assert.equal(slides.length, 2);

      const postRes = await app.request("/api/doc/slides-test/blocks/deck/slides", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Scratchpad-Caller": "test:owner",
        },
        body: JSON.stringify({
          slide: { id: "mid", title: "Middle", blocks: [] },
          afterSlideId: "intro",
        }),
      });
      assert.equal(postRes.status, 200);

      const reorderRes = await app.request(
        "/api/doc/slides-test/blocks/deck/slides/reorder",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Scratchpad-Caller": "test:owner",
          },
          body: JSON.stringify({ slideIds: ["wrap", "mid", "intro"] }),
        },
      );
      assert.equal(reorderRes.status, 200);

      const delRes = await app.request(
        "/api/doc/slides-test/blocks/deck/slides/mid",
        {
          method: "DELETE",
          headers: { "X-Scratchpad-Caller": "test:owner" },
        },
      );
      assert.equal(delRes.status, 200);

      const finalIds = runCli(["slide", "ls", "deck", "-q"], env).trim().split("\n");
      assert.deepEqual(finalIds, ["wrap", "intro"]);
    } finally {
      ctx.db.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
