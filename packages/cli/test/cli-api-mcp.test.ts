import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createHttpApp, createStandaloneContext } from "../src/server.ts";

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

      // Note thread lifecycle
      const noteId = runCli(
        ["note", "add", "Check layout spacing", "--quote", "Intro", "-q"],
        env,
      ).trim();
      runCli(["note", "reply", noteId, "Looks clean now", "--resolve"], env);
      const note = JSON.parse(runCli(["note", "get", noteId, "--json"], env));
      assert.equal(note.resolved, true);
      assert.equal(note.replies.length, 1);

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
  it("exposes all 12 tools and executes a full canvas + canonical task + session list round-trip", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sp-mcp-test-"));
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliPath, "mcp", "--port", "49321", "--session", "mcp-e2e"],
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
        "scratchpad_comment",
        "scratchpad_read",
        "scratchpad_remove_block",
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
          blocks: [{ id: "board", type: "board", source: "tasks", columns: [] }],
        },
      });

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

      const sessListRes = await client.callTool({
        name: "scratchpad_session_list",
        arguments: {},
      });
      const sessListText = (sessListRes.content as Array<{ text: string }>)[0].text;
      const sessList = JSON.parse(sessListText);
      assert.equal(sessList.length, 1);
      assert.equal(sessList[0].id, "mcp-e2e");
      assert.equal(sessList[0].accessMode, "read-only");
    } finally {
      await client.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
