import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { BOT_DRIVE_MCP_SCRIPT, botDriveMcpServer, renderDriveMcpScript } from "./bot-drive";

test("the Drive MCP server relays to Nexus with the run's token, and moves files between Drive and this computer", async () => {
  const seen: Array<{ url: string; token: string | undefined; body: Record<string, any> }> = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw);
      seen.push({ url: req.url!, token: req.headers["x-nexux-vault-token"] as string, body });
      res.setHeader("content-type", "application/json");
      if (body.tool === "accounts") return res.end(JSON.stringify(["me@x.com"]));
      if (body.tool === "download") return res.end(JSON.stringify({ name: "PRD.docx", mimeType: "x", size: 5, base64: Buffer.from("hello").toString("base64") }));
      if (body.tool === "read" && body.fileId === "nope") {
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: "Google Drive: File not found" }));
      }
      res.end(JSON.stringify({ id: "f1", name: body.name ?? "x" }));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drive-mcp-"));
  const script = path.join(dir, "drive-mcp.js");
  fs.writeFileSync(script, renderDriveMcpScript());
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
  const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
    send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
    return (await waitFor(id)).result;
  };

  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal((await waitFor(1)).result.serverInfo.name, "nexus-drive");
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(
    (await waitFor(2)).result.tools.map((t: { name: string }) => t.name),
    ["drive_accounts", "drive_search", "drive_read", "drive_download", "drive_upload", "drive_create_file", "drive_create_folder"],
  );

  assert.match((await callTool(3, "drive_accounts", {})).content[0].text, /me@x\.com/);
  const missing = await callTool(4, "drive_read", { fileId: "nope" });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /File not found/);

  // A download lands as a file: into a folder under its own name.
  const into = path.join(dir, "out");
  fs.mkdirSync(into);
  const saved = JSON.parse((await callTool(5, "drive_download", { fileId: "f1", path: into })).content[0].text);
  assert.equal(saved.saved, path.join(into, "PRD.docx"));
  assert.equal(fs.readFileSync(saved.saved, "utf8"), "hello");

  // An upload reads the file and sends its bytes, typed by extension.
  const local = path.join(dir, "report.md");
  fs.writeFileSync(local, "# Report");
  await callTool(6, "drive_upload", { path: local, convertTo: "document" });
  const up = seen.find((s) => s.body.tool === "create_file")!.body;
  assert.equal(up.name, "report.md");
  assert.equal(up.mimeType, "text/markdown");
  assert.equal(Buffer.from(up.base64, "base64").toString(), "# Report");
  assert.equal(up.convertTo, "document");
  assert.equal((await callTool(7, "drive_upload", { path: path.join(dir, "nope.txt") })).isError, true);

  child.kill();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  assert.ok(seen.every((s) => s.token === "tok" && s.url === "/api/bots/bot1/drive"));
});

test("the Drive MCP entry carries no Google token, only where to ask and the run's token", () => {
  const entry = botDriveMcpServer({ nexusUrl: "http://host.docker.internal:3100", botId: "b", token: "t" });
  assert.deepEqual(entry.args, [BOT_DRIVE_MCP_SCRIPT]);
  assert.deepEqual(Object.keys(entry.env).sort(), ["NEXUS_URL", "NEXUX_BOT_ID", "NEXUX_VAULT_TOKEN"]);
});
