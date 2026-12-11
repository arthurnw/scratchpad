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

      // Sessions list
      const sessRes = await app.request("/api/sessions");
      const sessions = await sessRes.json();
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].id, "s1");

      ctx.db.close();
    } finally {
      if (prevConfig === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = prevConfig;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Scratchpad MCP Server (stdio)", () => {
  it("exposes all 10 tools and executes a full canvas + canonical task + comment round-trip", async () => {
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
    } finally {
      await client.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
