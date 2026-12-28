import { strict as assert } from "node:assert";
import { after, before, test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
import { prisma } from "@nexux/db";

import { handleNavCallback } from "./telegram-sessions";
import {
  bind,
  deliver,
  parseKey,
  parseTopics,
  setTopicsOn,
  settleTopics,
  targetOf,
  targetOfThread,
  threadOf,
  topicName,
  unbind,
} from "./telegram-topics";

type Call = { method: string; body: Record<string, unknown> };
const calls: Call[] = [];
const realFetch = globalThis.fetch;
/** Threads the fake Telegram says were deleted. */
const deleted = new Set<number>();
let nextThread = 500;
let mine: { bot: string; conv: string };

before(async () => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const method = String(url).split("/").pop()!;
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ method, body });
    if (method === "createForumTopic") return new Response(JSON.stringify({ ok: true, result: { message_thread_id: ++nextThread, name: body.name } }));
    if (method === "sendMessage" && deleted.has(Number(body.message_thread_id))) {
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: message thread not found" }));
    }
    if (method === "sendMessage") return new Response(JSON.stringify({ ok: true, result: { message_id: calls.length } }));
    return new Response(JSON.stringify({ ok: true, result: true }));
  }) as typeof fetch;
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  const project = await prisma.project.create({ data: { name: "landing", workspaceId: "ws-default" } });
  const bot = await prisma.bot.create({ data: { name: "landing chat", kind: "nexus", projectId: project.id, workspaceId: "ws-default" } });
  const conv = await prisma.botConversation.create({ data: { botId: bot.id, title: "deploy" } });
  mine = { bot: bot.id, conv: conv.id };
});

after(() => {
  globalThis.fetch = realFetch;
});

test("the map: a thread talks to one target, a target goes to its newest thread", () => {
  let list = bind([], 10, { k: "proj", id: "b1" });
  list = bind(list, 11, { k: "conv", id: "c1" });
  // The project's topic became its conversation's once the answer said which.
  list = bind(list, 10, { k: "conv", id: "c1" });
  assert.equal(threadOf(list, { k: "conv", id: "c1" }), 10);
  assert.equal(threadOf(list, { k: "proj", id: "b1" }), null);
  assert.deepEqual(targetOf(list, 11), { k: "conv", id: "c1" });
  assert.equal(targetOf(unbind(list, 11), 11), null);
  assert.deepEqual(parseTopics(JSON.stringify(list)), list);
  assert.deepEqual(parseTopics(JSON.stringify([[0, "conv:a"], [5, "nope:a"], ["x", "conv:a"], [6, "bot:ok"]])), [[6, "bot:ok"]]);
  assert.deepEqual(parseTopics("garbage"), []);
  assert.deepEqual(parseKey("conv:abc"), { k: "conv", id: "abc" });
  assert.equal(parseKey("conv:../x"), null);
  assert.equal(topicName("x".repeat(200)).length, 128);
});

test("with topics, Open its topic makes one, with a first line, instead of Chat here", async () => {
  const chat = 71;
  setTopicsOn(chat, true);
  calls.length = 0;
  const msg = { message_id: 3, chat: { id: chat }, text: "old" };
  await handleNavCallback("TOKEN", null, { id: "cb", data: `nx:v:${mine.conv}`, message: msg });
  const detail = calls.find((c) => c.method === "editMessageText")!;
  assert.match(JSON.stringify(detail.body.reply_markup), /Open its topic/);

  calls.length = 0;
  await handleNavCallback("TOKEN", null, { id: "cb2", data: `nx:m:${mine.conv}`, message: msg });
  const made = calls.find((c) => c.method === "createForumTopic")!;
  assert.equal(made.body.name, "landing · deploy");
  const thread = await (async () => {
    const t = calls.find((c) => c.method === "sendMessage")!;
    assert.match(String(t.body.text), /Write here/);
    return Number(t.body.message_thread_id);
  })();
  assert.deepEqual(await targetOfThread(chat, thread), { k: "conv", id: mine.conv });
  assert.match(String(calls.find((c) => c.method === "editMessageText")!.body.text), /own topic/);

  // Again: the same topic, not a second one.
  calls.length = 0;
  await handleNavCallback("TOKEN", null, { id: "cb3", data: `nx:m:${mine.conv}`, message: msg });
  assert.ok(!calls.some((c) => c.method === "createForumTopic"));
});

test("a topic that talks to nothing yet becomes the one picked in it", async () => {
  const chat = 72;
  setTopicsOn(chat, true);
  calls.length = 0;
  const msg = { message_id: 4, chat: { id: chat }, text: "home", message_thread_id: 900, is_topic_message: true };
  await handleNavCallback("TOKEN", null, { id: "cb", data: `nx:m:${mine.conv}`, message: msg });
  assert.ok(!calls.some((c) => c.method === "createForumTopic"));
  assert.deepEqual(await targetOfThread(chat, 900), { k: "conv", id: mine.conv });
  assert.match(String(calls.find((c) => c.method === "editMessageText")!.body.text), /This topic is now/);
});

test("a notice goes into the target's topic; one the user deleted is made again", async () => {
  const chat = 73;
  setTopicsOn(chat, true);
  calls.length = 0;
  const first = await deliver("TOKEN", chat, { k: "conv", id: mine.conv }, { text: "hola" });
  assert.ok(first?.thread);
  deleted.add(first.thread);
  calls.length = 0;
  const second = await deliver("TOKEN", chat, { k: "conv", id: mine.conv }, { text: "otra vez" });
  assert.ok(second?.thread && second.thread !== first.thread);
  assert.equal(calls.filter((c) => c.method === "createForumTopic").length, 1);
  assert.equal(await targetOfThread(chat, first.thread), null);
});

test("without topics, a notice goes to the chat as before", async () => {
  const chat = 74;
  setTopicsOn(chat, false);
  calls.length = 0;
  const sent = await deliver("TOKEN", chat, { k: "conv", id: mine.conv }, { text: "hola" });
  assert.ok(sent);
  assert.equal(sent.thread, undefined);
  assert.ok(!calls.some((c) => c.method === "createForumTopic"));
  assert.equal(calls[0].body.message_thread_id, undefined);
});

test("a conversation marked done closes its topics and forgets them", async () => {
  await prisma.settings.upsert({ where: { key: "telegram_bot_token" }, update: { value: "TOKEN" }, create: { key: "telegram_bot_token", value: "TOKEN" } });
  const chat = 75;
  setTopicsOn(chat, true);
  const sent = await deliver("TOKEN", chat, { k: "conv", id: mine.conv }, { text: "hola" });
  calls.length = 0;
  await settleTopics({ k: "conv", id: mine.conv });
  assert.ok(calls.some((c) => c.method === "closeForumTopic" && c.body.message_thread_id === sent!.thread));
  assert.match(String(calls.find((c) => c.method === "editForumTopic")!.body.name), /^✅ landing · deploy/);
  assert.equal(await targetOfThread(chat, sent!.thread!), null);
});

test("writing in a topic sends it to that topic's conversation, though Telegram marks it a reply to the topic", async () => {
  const { handleUpdate } = await import("./telegram");
  const { bindThread } = await import("./telegram-topics");
  const chat = 76;
  setTopicsOn(chat, true);
  await bindThread(chat, 600, { k: "conv", id: mine.conv });
  const before = await prisma.botRun.count({ where: { conversationId: mine.conv } });
  await handleUpdate("TOKEN", new Map([[String(chat), null]]), {
    update_id: 1,
    message: {
      message_id: 601,
      text: "sube la landing",
      chat: { id: chat },
      message_thread_id: 600,
      is_topic_message: true,
      reply_to_message: { message_id: 600 },
    },
  });
  assert.equal(await prisma.botRun.count({ where: { conversationId: mine.conv } }), before + 1);
  const run = await prisma.botRun.findFirst({ where: { prompt: "sube la landing", conversationId: mine.conv } });
  assert.ok(run);
  // Ends the wait for its answer, so the test process can exit.
  await prisma.botRun.update({ where: { id: run.id }, data: { status: "canceled" } });
  await new Promise((r) => setTimeout(r, 3500));
  const stopped = calls.find((c) => c.method === "sendMessage" && /Stopped/.test(String(c.body.text)));
  assert.equal(stopped?.body.message_thread_id, 600);
});
