import { strict as assert } from "node:assert";
import { after, before, test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
import { prisma } from "@nexux/db";

import { handleUpdate, type TelegramUpdate } from "./telegram";
import {
  GROUP_ADMIN_RIGHTS,
  botChatRows,
  consumeGroupCode,
  createGroupCode,
  groupCodeFromStart,
  groupLinkUrl,
  groupOf,
  isMuted,
  migrateChat,
  parseGroupLink,
  setGroup,
  setMuted,
} from "./telegram-places";
import { bindThread, targetOfThread } from "./telegram-topics";

type Call = { method: string; body: Record<string, unknown> };
const calls: Call[] = [];
const realFetch = globalThis.fetch;
let ids: { project: string; nexus: string; standalone: string };

before(async () => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const method = String(url).split("/").pop()!;
    calls.push({ method, body: JSON.parse(String(init?.body ?? "{}")) });
    if (method === "getChat") return new Response(JSON.stringify({ ok: true, result: { is_forum: false, title: "acme" } }));
    if (method === "sendMessage") return new Response(JSON.stringify({ ok: true, result: { message_id: calls.length } }));
    return new Response(JSON.stringify({ ok: true, result: true }));
  }) as typeof fetch;
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  const project = await prisma.project.create({ data: { name: "landing", workspaceId: "ws-default" } });
  const nexus = await prisma.bot.create({ data: { name: "landing chat", kind: "nexus", projectId: project.id, workspaceId: "ws-default" } });
  const standalone = await prisma.bot.create({ data: { name: "Redactor", workspaceId: "ws-default" } });
  ids = { project: project.id, nexus: nexus.id, standalone: standalone.id };
});

after(() => {
  globalThis.fetch = realFetch;
});

const say = (chat: number, text: string, extra: Partial<NonNullable<TelegramUpdate["message"]>> = {}): TelegramUpdate => ({
  update_id: 1,
  message: { message_id: 1, text, chat: { id: chat }, ...extra },
});

test("a group link is a one-use code asking the bot in as a topic admin", () => {
  assert.equal(groupCodeFromStart("grp_abcdefghijklmnopqrstuvwx"), "abcdefghijklmnopqrstuvwx");
  assert.equal(groupCodeFromStart("grp_short"), null);
  assert.equal(groupCodeFromStart("link_abcdefghijklmnopqrstuvwx"), null);
  assert.equal(groupCodeFromStart(undefined), null);
  assert.equal(groupLinkUrl("acme_bot", "CODE"), `https://t.me/acme_bot?startgroup=grp_CODE&admin=${GROUP_ADMIN_RIGHTS}`);
  assert.match(GROUP_ADMIN_RIGHTS, /manage_topics/);
  assert.deepEqual(parseGroupLink(JSON.stringify({ k: "bot", id: "b1", expiresAt: 2000 }), 1000), { k: "bot", id: "b1" });
  assert.equal(parseGroupLink(JSON.stringify({ k: "bot", id: "b1", expiresAt: 500 }), 1000), null);
  assert.equal(parseGroupLink(JSON.stringify({ k: "x", id: "b1", expiresAt: 2000 }), 1000), null);
});

test("a code works once, before it expires, and only the newest of a place", async () => {
  const a = await createGroupCode({ k: "bot", id: ids.standalone });
  const b = await createGroupCode({ k: "bot", id: ids.standalone });
  assert.equal(await consumeGroupCode(a.code), null);
  assert.deepEqual(await consumeGroupCode(b.code), { k: "bot", id: ids.standalone });
  assert.equal(await consumeGroupCode(b.code), null);
  const old = await createGroupCode({ k: "proj", id: ids.project }, Date.now() - 11 * 60 * 1000);
  assert.equal(await consumeGroupCode(old.code), null);
});

test("/start grp_<code> in a group makes it the bot's, and the bot's group routes to it alone", async () => {
  const { code } = await createGroupCode({ k: "bot", id: ids.standalone });
  calls.length = 0;
  await handleUpdate("TOKEN", new Map(), say(-500, `/start@acme_bot grp_${code}`));
  assert.equal(await groupOf({ k: "bot", id: ids.standalone }), "-500");
  assert.match(String(calls.find((c) => c.method === "sendMessage")!.body.text), /This group is now 🤖 <b>Redactor<\/b>/);
  assert.deepEqual(await botChatRows(), [{ chatId: "-500", projectId: `bot:${ids.standalone}` }]);
  // Used: a second time it is refused.
  calls.length = 0;
  await handleUpdate("TOKEN", new Map(), say(-501, `/start grp_${code}`));
  assert.match(String(calls[0].body.text), /expired or was already used/);
  assert.equal(await groupOf({ k: "bot", id: ids.standalone }), "-500");
});

test("the project id alone no longer links a group", async () => {
  calls.length = 0;
  await handleUpdate("TOKEN", new Map(), say(-777, `/start ${ids.project}`));
  assert.equal(await groupOf({ k: "proj", id: ids.project }), null);
});

test("plain text in a project's group goes to that project's chat", async () => {
  await setGroup({ k: "proj", id: ids.project }, "-600");
  const before = await prisma.botRun.count({ where: { botId: ids.nexus } });
  await handleUpdate("TOKEN", new Map([["-600", new Set([ids.project])]]), say(-600, "revisa el deploy"));
  const run = await prisma.botRun.findFirst({ where: { botId: ids.nexus, prompt: "revisa el deploy" } });
  assert.ok(run);
  assert.equal(await prisma.botRun.count({ where: { botId: ids.nexus } }), before + 1);
  // Ends the wait for its answer, so the test can exit.
  await prisma.botRun.update({ where: { id: run.id }, data: { status: "canceled" } });
  await new Promise((r) => setTimeout(r, 3500));
});

test("a topic the person makes in a project's group is a new conversation with its name", async () => {
  await handleUpdate("TOKEN", new Map([["-600", new Set([ids.project])]]), {
    update_id: 2,
    message: { message_id: 50, chat: { id: -600 }, message_thread_id: 50, is_topic_message: true, forum_topic_created: { name: "Arreglar login" }, from: { id: 1 } },
  });
  const conv = await prisma.botConversation.findFirst({ where: { botId: ids.nexus, title: "Arreglar login" } });
  assert.ok(conv);
  assert.deepEqual(await targetOfThread(-600, 50), { k: "conv", id: conv.id });
});

test("turning Topics on moves the group's id, and what was saved under it", async () => {
  await bindThread(-600, 77, { k: "conv", id: "c1" });
  await handleUpdate("TOKEN", new Map([["-600", new Set([ids.project])]]), {
    update_id: 3,
    message: { message_id: 60, chat: { id: -600 }, migrate_to_chat_id: -100600 },
  });
  assert.equal(await groupOf({ k: "proj", id: ids.project }), "-100600");
  assert.deepEqual(await targetOfThread(-100600, 77), { k: "conv", id: "c1" });
  assert.equal(await targetOfThread(-600, 77), null);
  await setGroup({ k: "bot", id: ids.standalone }, "-900");
  await migrateChat(-900, -100900);
  assert.equal(await groupOf({ k: "bot", id: ids.standalone }), "-100900");
});

test("a place can be muted and unmuted", async () => {
  const p = { k: "bot" as const, id: ids.standalone };
  assert.equal(await isMuted(p), false);
  await setMuted(p, true);
  assert.equal(await isMuted(p), true);
  await setMuted(p, false);
  assert.equal(await isMuted(p), false);
});
