import { strict as assert } from "node:assert";
import { test } from "node:test";

import { terminalToken, upgradeRejection } from "./access";

const expected = { token: "s3cret-token", webOrigin: "http://100.64.0.7:3030" };

test("the token is required and must match", () => {
  assert.match(upgradeRejection({ host: "localhost:3002" }, expected) ?? "", /token/);
  assert.match(upgradeRejection({ host: "localhost:3002", token: "nope" }, expected) ?? "", /token/);
  assert.equal(upgradeRejection({ host: "localhost:3002", token: expected.token }, expected), null);
});

test("a browser on the dashboard's host or configured origin may connect", () => {
  const ok = (origin: string, host: string) =>
    upgradeRejection({ origin, host, token: expected.token }, expected);
  assert.equal(ok("http://localhost:3333", "localhost:3002"), null);
  assert.equal(ok("http://127.0.0.1:51234", "127.0.0.1:51999"), null);
  assert.equal(ok("http://[::1]:3333", "[::1]:3002"), null);
  // Behind a proxy the socket's Host differs; the configured origin still counts.
  assert.equal(ok("http://100.64.0.7:3030", "nexux:3002"), null);
});

test("a page from elsewhere is refused even with the token", () => {
  const refused = (origin: string) =>
    upgradeRejection({ origin, host: "localhost:3002", token: expected.token }, expected);
  assert.match(refused("https://evil.example") ?? "", /origin/);
  assert.match(refused("null") ?? "", /origin/);
  assert.match(refused("http://localhost.evil.example") ?? "", /origin/);
});

test("the token is stable within a process and can be fixed from the environment", () => {
  const before = process.env.NEXUX_TERMINAL_TOKEN;
  delete process.env.NEXUX_TERMINAL_TOKEN;
  try {
    const minted = terminalToken();
    assert.ok(minted.length >= 40);
    assert.equal(terminalToken(), minted);
    process.env.NEXUX_TERMINAL_TOKEN = "fixed";
    assert.equal(terminalToken(), "fixed");
  } finally {
    if (before === undefined) delete process.env.NEXUX_TERMINAL_TOKEN;
    else process.env.NEXUX_TERMINAL_TOKEN = before;
  }
});
