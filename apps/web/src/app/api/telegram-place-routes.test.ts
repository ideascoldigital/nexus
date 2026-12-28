import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import "./routes.test-setup";
import { prisma } from "@nexux/db";

import { GET, PATCH } from "./telegram/place/route";
import { POST } from "./telegram/place/link/route";

const realFetch = globalThis.fetch;
let botId = "";
before(async () => {
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  botId = (await prisma.bot.create({ data: { name: "Redactor", workspaceId: "ws-default" } })).id;
});
after(() => {
  globalThis.fetch = realFetch;
});

const post = (body: unknown, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request("http://127.0.0.1/api/telegram/place/link", { method: "POST", headers, body: JSON.stringify(body) });
const patch = (body: unknown) =>
  new Request("http://127.0.0.1/api/telegram/place", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the link is refused to what is not a local JSON request, and to an unknown place", async () => {
  assert.equal((await POST(post({ k: "bot", id: botId }, { "content-type": "text/plain" }))).status, 403);
  assert.equal((await POST(post({ k: "bot", id: "nope" }))).status, 404);
  assert.equal((await POST(post({ k: "x", id: botId }))).status, 400);
});

test("without a bot token there is no link; with one it is a one-use startgroup link", async () => {
  assert.equal((await POST(post({ k: "bot", id: botId }))).status, 409);
  globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, result: { username: "acme_bot" } }))) as typeof fetch;
  await prisma.settings.create({ data: { key: "telegram_bot_token", value: "123:abc", provider: "telegram", isActive: true } });
  const res = await POST(post({ k: "bot", id: botId }));
  assert.equal(res.status, 200);
  const body = (await res.json()) as { url: string };
  assert.match(body.url, /^https:\/\/t\.me\/acme_bot\?startgroup=grp_[A-Za-z0-9_-]{16,}&admin=manage_topics/);
});

test("mute and a group by hand are saved, and shown", async () => {
  globalThis.fetch = (async (url: string | URL | Request) => {
    const method = String(url).split("/").pop();
    if (method === "getChat") return new Response(JSON.stringify({ ok: true, result: { title: "Redactor HQ", is_forum: true } }));
    if (method === "getChatMember") return new Response(JSON.stringify({ ok: true, result: { status: "administrator" } }));
    return new Response(JSON.stringify({ ok: true, result: { username: "acme_bot" } }));
  }) as typeof fetch;
  assert.equal((await PATCH(patch({ k: "bot", id: botId, muted: true, group: "-100123" }))).status, 200);
  assert.equal((await PATCH(patch({ k: "bot", id: botId, group: "not-an-id" }))).status, 400);
  const view = (await (await GET(new Request(`http://127.0.0.1/api/telegram/place?k=bot&id=${botId}`))).json()) as {
    muted: boolean;
    group: { id: string; title: string; forum: boolean; admin: boolean };
  };
  assert.equal(view.muted, true);
  assert.deepEqual(view.group, { id: "-100123", title: "Redactor HQ", forum: true, admin: true });
  await PATCH(patch({ k: "bot", id: botId, group: null }));
  const back = (await (await GET(new Request(`http://127.0.0.1/api/telegram/place?k=bot&id=${botId}`))).json()) as { group: unknown };
  assert.equal(back.group, null);
});
