import assert from "node:assert/strict";
import { after, test } from "node:test";

import "./routes.test-setup";
import { prisma } from "@nexux/db";

import { POST } from "./telegram/link/route";

const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const req = (headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request("http://127.0.0.1/api/telegram/link", { method: "POST", headers, body: "{}" });

test("a request that is not JSON from this machine is refused", async () => {
  const res = await POST(req({ "content-type": "text/plain" }));
  assert.equal(res.status, 403);
});

test("without a bot token there is nothing to link", async () => {
  const res = await POST(req());
  assert.equal(res.status, 409);
});

test("with a token it answers a t.me link with a one-use code", async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, result: { username: "acme_bot" } }))) as typeof fetch;
  await prisma.settings.create({ data: { key: "telegram_bot_token", value: "123:abc", provider: "telegram", isActive: true } });
  const res = await POST(req());
  assert.equal(res.status, 200);
  const body = (await res.json()) as { url: string; expiresAt: number };
  assert.match(body.url, /^https:\/\/t\.me\/acme_bot\?start=link_[A-Za-z0-9_-]{20,}$/);
  assert.ok(body.expiresAt > Date.now());
});
