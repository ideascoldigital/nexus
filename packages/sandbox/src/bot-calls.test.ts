import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { BOT_CALLS_MCP_SCRIPT, botCallsMcpServer, renderCallsMcpScript } from "./bot-calls";

test("the call tool asks Nexus to phone the user with the run's token, and passes refusals on", async () => {
  const seen: Array<{ url: string; token: string | undefined; body: Record<string, unknown> }> = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw);
      seen.push({ url: req.url!, token: req.headers["x-nexux-vault-token"] as string, body });
      res.setHeader("content-type", "application/json");
      if (seen.length > 1) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: "You called less than a minute ago." }));
      }
      res.end(JSON.stringify({ ok: true, calling: true }));
    });
  });
  server.unref();
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calls-mcp-"));
  const script = path.join(dir, "calls-mcp.js");
  fs.writeFileSync(script, renderCallsMcpScript());
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, NEXUS_URL: `http://127.0.0.1:${port}/`, NEXUX_BOT_ID: "bot1", NEXUX_VAULT_TOKEN: "tok" },
  });
  const replies: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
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
  try {
    send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    assert.deepEqual((await waitFor(1)).result.tools.map((t: { name: string }) => t.name), ["call_me"]);
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "call_me", arguments: { message: "El deploy terminó." } } });
    assert.equal((await waitFor(2)).result.content[0].text, "Calling the user now.");
    assert.deepEqual(seen[0], { url: "/api/bots/bot1/call", token: "tok", body: { message: "El deploy terminó." } });
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "call_me", arguments: { message: "otra" } } });
    const refused = (await waitFor(3)).result;
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /less than a minute/);
  } finally {
    child.kill();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(botCallsMcpServer({ nexusUrl: "http://n", botId: "b", token: "t" }), {
    command: "node",
    args: [BOT_CALLS_MCP_SCRIPT],
    env: { NEXUS_URL: "http://n", NEXUX_BOT_ID: "b", NEXUX_VAULT_TOKEN: "t" },
  });
});
