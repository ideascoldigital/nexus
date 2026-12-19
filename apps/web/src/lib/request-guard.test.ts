import assert from "node:assert/strict";
import { test } from "node:test";

import { apiRequestRejection, hostAllowed } from "./request-guard";

const ENV = { NEXUX_WEB_ORIGIN: "https://nexus.tail1234.ts.net" };

function check(
  method: string,
  pathname: string,
  headers: Record<string, string>,
  env: Record<string, string> = ENV,
): string | null {
  return apiRequestRejection({ method, pathname, headers: new Headers(headers) }, env);
}

test("loopback, IP addresses and the configured origin are served; other names are not", () => {
  for (const host of ["localhost:3333", "127.0.0.1:3030", "[::1]:3030", "100.64.0.7:3030", "192.168.1.20:3333", "nexus.tail1234.ts.net"]) {
    assert.equal(hostAllowed(host, ENV), true, host);
  }
  for (const host of ["evil.example", "rebind.evil.example:3333", "host.docker.internal:3333", "localhost.evil.example", ""]) {
    assert.equal(hostAllowed(host, ENV), false, host);
  }
  assert.equal(hostAllowed("box.lan:3030", { NEXUX_ALLOWED_HOSTS: "other.lan, Box.lan" }), true);
});

test("a rebound name cannot read the API", () => {
  const reason = check("GET", "/api/projects/p1/env-vars/e1/reveal", { host: "rebind.evil.example:3333", "sec-fetch-site": "same-origin" });
  assert.match(reason ?? "", /host name/);
});

test("the app's own requests pass", () => {
  assert.equal(check("GET", "/api/projects", { host: "localhost:3333", "sec-fetch-site": "same-origin" }), null);
  assert.equal(check("POST", "/api/settings", { host: "localhost:3333", "sec-fetch-site": "same-origin", origin: "http://localhost:3333" }), null);
  // Plain http on a tailnet address: no Sec-Fetch-Site, Origin only.
  assert.equal(check("POST", "/api/settings", { host: "100.64.0.7:3030", origin: "http://100.64.0.7:3030" }), null);
  // Behind `tailscale serve` the Host can be the upstream's.
  assert.equal(check("DELETE", "/api/bots/b1", { host: "127.0.0.1:3030", origin: "https://nexus.tail1234.ts.net" }), null);
});

test("a write another site sends is refused, with or without Sec-Fetch-Site", () => {
  const host = { host: "localhost:3333" };
  assert.match(check("POST", "/api/settings", { ...host, "sec-fetch-site": "cross-site", "content-type": "text/plain" }) ?? "", /cross-site/);
  assert.match(check("POST", "/api/settings", { ...host, "sec-fetch-site": "same-site" }) ?? "", /cross-site/);
  assert.match(check("POST", "/api/settings", { ...host, origin: "https://evil.example" }) ?? "", /cross-site/);
  assert.match(check("PUT", "/api/settings", { ...host, origin: "null" }) ?? "", /cross-site/);
  // Same name, another port: a different local app is still another origin.
  assert.match(check("POST", "/api/settings", { ...host, origin: "http://localhost:5173" }) ?? "", /cross-site/);
});

test("a read another site embeds is refused; the user's navigation is not", () => {
  const host = { host: "localhost:3333" };
  assert.match(check("GET", "/api/skills/registry/resolve", { ...host, "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" }) ?? "", /cross-site/);
  assert.equal(check("GET", "/api/google/oauth/callback", { ...host, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" }), null);
  assert.equal(check("GET", "/api/projects", { ...host, "sec-fetch-site": "none", "sec-fetch-mode": "navigate" }), null);
});

test("clients that are not browsers are left to the routes", () => {
  assert.equal(check("POST", "/api/bots/b1/runs", { host: "127.0.0.1:3030" }), null);
  assert.equal(check("GET", "/api/version", { host: "anything.example" }), null);
  assert.equal(check("POST", "/api/mcp", { host: "anything.example", origin: "https://claude.ai" }), null);
});

test("a bot's computer reaches its token-guarded tools by name, and nothing else", () => {
  const host = { host: "host.docker.internal:3333" };
  for (const tool of ["vault", "vault/fill", "gmail", "calendar", "drive", "sheets", "call"]) {
    assert.equal(check("POST", `/api/bots/b1/${tool}`, host), null, tool);
  }
  assert.match(check("POST", "/api/bots/b1/runs", host) ?? "", /host name/);
  assert.match(check("GET", "/api/bots", host) ?? "", /host name/);
  assert.match(check("GET", "/api/projects/p1/env-vars/e1/reveal", host) ?? "", /host name/);
});
