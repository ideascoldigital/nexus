import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import test from "node:test";

import { connectorById, connectorServers, validateConnectorValues } from "./connectors";
import { WHATSAPP_TOOL_NAMES } from "./whatsapp-mcp";

test("the WhatsApp server calls Simplifybot's public API with the key, and says why it was refused", async () => {
  const seen: { method: string; url: string; key: string | undefined; body: Record<string, unknown> | null }[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      seen.push({ method: req.method!, url: req.url!, key: req.headers["x-api-key"] as string | undefined, body });
      res.setHeader("content-type", "application/json");
      if (req.url!.startsWith("/api/v1/public/contacts?")) return res.end(JSON.stringify({ items: [{ id: "c1", name: "Ana" }] }));
      if (req.url === "/api/v1/public/whatsapp-templates?status=APPROVED") {
        return res.end(
          JSON.stringify({
            data: [
              { name: "promo", language: "es", status: "APPROVED", category: "MARKETING", components: [{ type: "BODY", text: "Oferta: {{1}}" }] },
              { name: "aviso", language: "es", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "{{1}}" }] },
            ],
          }),
        );
      }
      if (req.url === "/api/v1/public/messages/template" && body.phone === "+573000000000") {
        res.statusCode = 429;
        res.setHeader("retry-after", "30");
        return res.end(JSON.stringify({ code: "rate_limited", message: "Too many templates" }));
      }
      if (req.url === "/api/v1/public/messages/template") return res.end(JSON.stringify({ messageId: "wamid.1", status: "sent" }));
      res.end("{}");
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  server.unref(); // a failed assertion below must not keep the test process alive
  const port = (server.address() as { port: number }).port;

  // Exactly the entry the catalog hands a bot or the chat.
  const def = connectorById("whatsapp")!;
  const checked = validateConnectorValues(def, { token: "sbk_test", apiUrl: `https://example.com/api/v1` });
  assert.ok(checked.ok);
  const entry = connectorServers([{ id: "whatsapp", values: checked.values }]).whatsapp as { command: string; args: string[]; env: Record<string, string> };
  assert.equal(entry.command, "node");
  assert.deepEqual(Object.keys(entry.env).sort(), ["SIMPLIFYBOT_API_KEY", "SIMPLIFYBOT_API_URL"]);

  const child = spawn(process.execPath, entry.args, {
    env: { ...entry.env, PATH: process.env.PATH ?? "", SIMPLIFYBOT_API_URL: `http://127.0.0.1:${port}/api/v1/` } as unknown as NodeJS.ProcessEnv,
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON-RPC replies, read loosely
  const replies: Record<string, any>[] = [];
  let buf = "";
  child.stdout.on("data", (c: Buffer) => {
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
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    assert.equal((await waitFor(1)).result.serverInfo.name, "nexus-whatsapp");
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    assert.deepEqual((await waitFor(2)).result.tools.map((t: { name: string }) => t.name), [...WHATSAPP_TOOL_NAMES]);

    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "whatsapp_contacts", arguments: { search: "Ana" } } });
    assert.match((await waitFor(3)).result.content[0].text, /"name": "Ana"/);
    assert.equal(seen.at(-1)!.url, "/api/v1/public/contacts?search=Ana&limit=20");
    assert.equal(seen.at(-1)!.key, "sbk_test");

    send({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "whatsapp_send_template",
        arguments: { phone: "+57 (300) 123-4567", template: "factura", language: "es", parameters: ["Ana", 3], headerLink: "https://x.co/f.pdf", headerFilename: "f.pdf" },
      },
    });
    assert.match((await waitFor(4)).result.content[0].text, /wamid\.1/);
    assert.deepEqual(seen.at(-1)!.body, {
      phone: "+573001234567",
      template: { name: "factura", language: "es", parameters: ["Ana", "3"], header: { type: "document", link: "https://x.co/f.pdf", filename: "f.pdf" } },
    });

    send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "whatsapp_send_template", arguments: { phone: "+573000000000", template: "x" } } });
    const limited = (await waitFor(5)).result;
    assert.equal(limited.isError, true);
    assert.match(limited.content[0].text, /429 rate_limited: Too many templates \(retry after 30s\)/);

    send({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "whatsapp_send_template", arguments: { phone: "1", contactId: "c1", template: "x" } } });
    assert.match((await waitFor(6)).result.content[0].text, /exactly one of phone, contactId or conversationId/);
    assert.equal(seen.length, 3);

    // Plain text: it picks the approved template that carries it.
    send({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "whatsapp_send", arguments: { contactId: "c1", message: "Tu factura\nestá lista" } } });
    const sent = JSON.parse((await waitFor(7)).result.content[0].text);
    assert.equal(sent.template, "aviso");
    assert.equal(sent.sentText, "Tu factura · está lista");
    assert.deepEqual(seen.at(-1)!.body, { contactId: "c1", template: { name: "aviso", language: "es", parameters: ["Tu factura · está lista"] } });
  } finally {
    child.kill();
    server.close();
  }
});

test("the key must look like a Simplifybot key, and the URL must be https", () => {
  const def = connectorById("whatsapp")!;
  assert.equal(validateConnectorValues(def, { token: "sk_live" }).ok, false);
  assert.equal(validateConnectorValues(def, { token: "sbk_1", apiUrl: "http://x" }).ok, false);
  const ok = validateConnectorValues(def, { token: "sbk_1" });
  assert.ok(ok.ok);
  assert.equal(ok.values.apiUrl, undefined);
});
