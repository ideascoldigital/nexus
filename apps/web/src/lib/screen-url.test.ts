import { strict as assert } from "node:assert";
import { test } from "node:test";

import { isLoopbackHost, viewerScreenUrl } from "./screen-url";

const EMBED = "http://127.0.0.1:41234/nexux-screen.html?password=pw&view_only=1";
const FULL = "http://127.0.0.1:41234/vnc.html?autoconnect=1&password=pw";

test("a browser on this machine keeps the loopback URL", () => {
  assert.equal(viewerScreenUrl(EMBED, "cm1", { protocol: "http:", hostname: "localhost" }, null), EMBED);
  assert.equal(viewerScreenUrl(EMBED, "cm1", { protocol: "http:", hostname: "127.0.0.1" }, 3002), EMBED);
  assert.ok(isLoopbackHost("[::1]"));
  assert.ok(!isLoopbackHost("100.76.218.75"));
});

test("another machine goes through the terminal server's relay", () => {
  assert.equal(
    viewerScreenUrl(EMBED, "cm1", { protocol: "http:", hostname: "100.76.218.75" }, 3002),
    "http://100.76.218.75:3002/screen/cm1/nexux-screen.html?password=pw&view_only=1",
  );
});

test("full noVNC is told where its websocket is", () => {
  const out = new URL(viewerScreenUrl(FULL, "cm1", { protocol: "https:", hostname: "nexus.example.ts.net" }, 3002)!);
  assert.equal(out.origin, "https://nexus.example.ts.net:3002");
  assert.equal(out.pathname, "/screen/cm1/vnc.html");
  assert.equal(out.searchParams.get("path"), "screen/cm1/websockify");
  assert.equal(out.searchParams.get("encrypt"), "1");
  assert.equal(out.searchParams.get("password"), "pw");
});

test("with no terminal port yet there is no URL to show", () => {
  assert.equal(viewerScreenUrl(EMBED, "cm1", { protocol: "http:", hostname: "100.76.218.75" }, null), null);
});
