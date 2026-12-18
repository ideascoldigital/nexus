import { strict as assert } from "node:assert";
import { after, before, test } from "node:test";
import http from "http";
import type { AddressInfo } from "net";
import { WebSocket, WebSocketServer } from "ws";

import { parseScreenPath, pipeScreenUpgrade, proxyScreenRequest, rewriteScreenPage } from "./screen-proxy";

const PAGE = `<script type="module">
rfb = new RFB(document.getElementById("screen"), "ws://" + location.host + "/websockify", {});
</script>`;

test("parseScreenPath takes a session and a noVNC path, nothing else", () => {
  assert.deepEqual(parseScreenPath("/screen/cm123abc/nexux-screen.html"), {
    sessionId: "cm123abc",
    rest: "nexux-screen.html",
  });
  assert.deepEqual(parseScreenPath("/screen/cm123abc/core/rfb.js"), { sessionId: "cm123abc", rest: "core/rfb.js" });
  assert.deepEqual(parseScreenPath("/screen/cm123abc/"), { sessionId: "cm123abc", rest: "" });
  assert.equal(parseScreenPath("/screen/cm123abc/../etc/passwd"), null);
  assert.equal(parseScreenPath("/screen/CM-1/x"), null);
  assert.equal(parseScreenPath("/screen/cm123abc"), null);
  assert.equal(parseScreenPath("/other/cm123abc/x"), null);
});

test("rewriteScreenPage points the websocket under the session's prefix", () => {
  const out = rewriteScreenPage(PAGE, "cm123abc");
  assert.ok(!out.includes(`"/websockify"`));
  assert.ok(out.includes(`location.host + "/screen/cm123abc/websockify"`));
  assert.ok(out.includes(`"wss://"`));
});

// A stand-in noVNC: the page, a file, and a websocket that echoes.
let upstream: http.Server;
let front: http.Server;
let frontPort = 0;

before(async () => {
  upstream = http.createServer((req, res) => {
    if (req.url === "/nexux-screen.html?password=x") {
      res.writeHead(200, { "content-type": "text/html", etag: '"abc"' });
      res.end(PAGE);
      return;
    }
    if (req.url === "/core/rfb.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end("export default 1;");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const wss = new WebSocketServer({ server: upstream, path: "/websockify" });
  wss.on("connection", (ws) => ws.on("message", (m) => ws.send(`echo:${m}`)));
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  const upPort = (upstream.address() as AddressInfo).port;

  front = http.createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    const p = parseScreenPath(url.pathname)!;
    proxyScreenRequest(req, res, { port: upPort, sessionId: p.sessionId, rest: p.rest, search: url.search });
  });
  front.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url!, "http://x");
    const p = parseScreenPath(url.pathname)!;
    pipeScreenUpgrade(req, socket, head, { port: upPort, rest: p.rest, search: url.search });
  });
  await new Promise<void>((r) => front.listen(0, "127.0.0.1", r));
  frontPort = (front.address() as AddressInfo).port;
});

after(async () => {
  front.closeAllConnections();
  upstream.closeAllConnections();
  await new Promise((r) => front.close(r));
  await new Promise((r) => upstream.close(r));
});

test("the screen page comes through rewritten, and not cached", async () => {
  const res = await fetch(`http://127.0.0.1:${frontPort}/screen/cm1/nexux-screen.html?password=x`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("etag"), null);
  const body = await res.text();
  assert.ok(body.includes(`"/screen/cm1/websockify"`));
});

test("other files pass through as they are", async () => {
  const res = await fetch(`http://127.0.0.1:${frontPort}/screen/cm1/core/rfb.js`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "export default 1;");
  assert.equal((await fetch(`http://127.0.0.1:${frontPort}/screen/cm1/missing.js`)).status, 404);
});

test("only reads are relayed", async () => {
  const res = await fetch(`http://127.0.0.1:${frontPort}/screen/cm1/core/rfb.js`, { method: "POST" });
  assert.equal(res.status, 405);
});

test("the websocket is joined to the screen's", async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${frontPort}/screen/cm1/websockify`);
  const reply = await new Promise<string>((resolve, reject) => {
    ws.once("open", () => ws.send("hi"));
    ws.once("message", (m) => resolve(String(m)));
    ws.once("error", reject);
  });
  ws.close();
  assert.equal(reply, "echo:hi");
});

test("a screen that is gone answers 502", async () => {
  const dead = http.createServer((req, res) => {
    proxyScreenRequest(req, res, { port: 1, sessionId: "cm1", rest: "core/rfb.js", search: "" });
  });
  await new Promise<void>((r) => dead.listen(0, "127.0.0.1", r));
  const res = await fetch(`http://127.0.0.1:${(dead.address() as AddressInfo).port}/x`);
  assert.equal(res.status, 502);
  await new Promise((r) => dead.close(r));
});
