import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { BOT_SHEETS_MCP_SCRIPT, botSheetsMcpServer, renderSheetsMcpScript, SHEETS_TOOL_NAMES } from "./bot-sheets";

test("the Sheets MCP server relays every tool to Nexus with the run's token", async () => {
  const seen: Array<{ url: string; token: string | undefined; body: Record<string, any> }> = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw);
      seen.push({ url: req.url!, token: req.headers["x-nexux-vault-token"] as string, body });
      res.setHeader("content-type", "application/json");
      if (body.tool === "update") {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: "sheets: rows must be a list of rows" }));
      }
      res.end(JSON.stringify({ range: "'Gastos 2026'!A36:F37", rows: 2 }));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sheets-mcp-"));
  const script = path.join(dir, "sheets-mcp.js");
  fs.writeFileSync(script, renderSheetsMcpScript());
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, NEXUS_URL: `http://127.0.0.1:${port}/`, NEXUX_BOT_ID: "bot1", NEXUX_VAULT_TOKEN: "tok" },
  });
  const replies: Array<Record<string, any>> = [];
  let buf = "";
  child.stdout.on("data", (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      replies.push(JSON.parse(buf.slice(0, i)));
      buf = buf.slice(i + 1);
    }
  });
  const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + "\n");
  const waitFor = async (id: number) => {
    for (let t = 0; t < 300; t++) {
      const r = replies.find((x) => x.id === id);
      if (r) return r;
      await new Promise((ok) => setTimeout(ok, 10));
    }
    throw new Error(`no reply ${id}`);
  };

  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.equal((await waitFor(1)).result.serverInfo.name, "nexus-sheets");
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual((await waitFor(2)).result.tools.map((t: { name: string }) => t.name), [...SHEETS_TOOL_NAMES]);

  const rows = [["2026-11-30", "ElevenLabs", "6.00"]];
  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "sheets_append", arguments: { spreadsheet: "1AbCdEfGhIjK", tab: "Gastos 2026", rows } } });
  assert.match((await waitFor(3)).result.content[0].text, /A36:F37/);
  assert.deepEqual(seen.at(-1)!.body, { spreadsheet: "1AbCdEfGhIjK", tab: "Gastos 2026", rows, tool: "append" });
  send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "sheets_update", arguments: { spreadsheet: "x", range: "B7", rows: [] } } });
  const bad = (await waitFor(4)).result;
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /list of rows/);

  child.kill();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  assert.ok(seen.every((s) => s.token === "tok" && s.url === "/api/bots/bot1/sheets"));
});

test("the Sheets MCP entry carries no Google token, only where to ask and the run's token", () => {
  const entry = botSheetsMcpServer({ nexusUrl: "http://host.docker.internal:3100", botId: "b", token: "t" });
  assert.deepEqual(entry.args, [BOT_SHEETS_MCP_SCRIPT]);
  assert.deepEqual(Object.keys(entry.env).sort(), ["NEXUS_URL", "NEXUX_BOT_ID", "NEXUX_VAULT_TOKEN"]);
});
