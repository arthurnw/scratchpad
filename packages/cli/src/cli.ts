#!/usr/bin/env node
import {
  ScratchpadBlockSchema,
  summarizeDocumentForAgent,
} from "@arthurnw/scratchpad-core";
import { z } from "zod";
import { runMcpServer } from "./mcp.ts";
import { createStandaloneContext, startHttpServer } from "./server.ts";

function getFlag(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(`--${name}`);
  if (idx >= 0 && idx + 1 < argv.length) return argv[idx + 1];
  return undefined;
}

const argv = process.argv.slice(2);
const cmd = argv[0] ?? "help";

if (cmd === "serve") {
  const port = Number(getFlag(argv, "port") ?? "4319");
  const session = getFlag(argv, "session") ?? "default";
  const ctx = createStandaloneContext();
  const { url } = startHttpServer(ctx, port);
  console.log(`Scratchpad running at ${url}/?session=${encodeURIComponent(session)}`);
} else if (cmd === "mcp") {
  const port = Number(getFlag(argv, "port") ?? "4319");
  const sessionId = getFlag(argv, "session") ?? "default";
  await runMcpServer({ port, sessionId });
} else if (cmd === "show") {
  const session = getFlag(argv, "session") ?? "default";
  const json = argv.includes("--json");
  const ctx = createStandaloneContext();
  const doc = ctx.store.get(session);
  if (!doc) {
    console.log(json ? "null" : "No scratchpad for this session.");
  } else {
    console.log(json ? JSON.stringify(doc, null, 2) : summarizeDocumentForAgent(doc));
  }
} else if (cmd === "set") {
  const session = getFlag(argv, "session") ?? "default";
  const data = getFlag(argv, "data");
  if (!data) {
    console.error("Missing --data '<json>'");
    process.exit(1);
  }
  const payload = z
    .object({
      title: z.string().min(1).max(200).optional(),
      subtitle: z.string().max(400).optional(),
      layout: z.string().max(200_000).nullable().optional(),
      blocks: z.array(ScratchpadBlockSchema).max(100).default([]),
      clearAnnotations: z.boolean().optional(),
    })
    .parse(JSON.parse(data));
  const ctx = createStandaloneContext();
  const doc = ctx.store.setDoc(session, payload);
  console.log(`Updated "${doc.title}" (rev ${doc.revision}, ${doc.blocks.length} block(s)).`);
} else if (cmd === "clear") {
  const session = getFlag(argv, "session") ?? "default";
  const ctx = createStandaloneContext();
  const ok = ctx.store.delete(session);
  console.log(ok ? "Cleared scratchpad." : "No scratchpad to clear.");
} else {
  console.log(`Usage:
  scratchpad serve [--port 4319] [--session default]
  scratchpad mcp   [--port 4319] [--session default]
  scratchpad show  [--session default] [--json]
  scratchpad set   [--session default] --data '<json>'
  scratchpad clear [--session default]`);
}
