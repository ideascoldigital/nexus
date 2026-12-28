import { strict as assert } from "node:assert";
import { after, before, test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
import { prisma } from "@nexux/db";

import { loadActive, saveActive } from "./telegram-active";
import { botDetailView, detailView, handleNavCallback, homeFor, parseNav, projectsView, sendToActive, sessionsView } from "./telegram-sessions";

type Call = { method: string; body: Record<string, unknown> };
const calls: Call[] = [];
const realFetch = globalThis.fetch;
let mine: { project: string; bot: string; conv: string; run: string; gmail: string };
let theirs: { project: string };

before(async () => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ ok: true, result: true }));
  }) as typeof fetch;
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  const project = await prisma.project.create({ data: { name: "landing", workspaceId: "ws-default" } });
  const other = await prisma.project.create({ data: { name: "secret", workspaceId: "ws-default" } });
  const bot = await prisma.bot.create({ data: { name: "landing chat", kind: "nexus", projectId: project.id, workspaceId: "ws-default" } });
  await prisma.bot.create({ data: { name: "secret chat", kind: "nexus", projectId: other.id, workspaceId: "ws-default" } });
  const session = await prisma.botSession.create({ data: { botId: bot.id, containerName: "t" } });
  const conv = await prisma.botConversation.create({ data: { botId: bot.id, title: "deploy" } });
  const run = await prisma.botRun.create({
    data: {
      botId: bot.id,
      sessionId: session.id,
      conversationId: conv.id,
      prompt: "x",
      status: "completed",
      needsInput: true,
      finishedAt: new Date(),
      result: 'Listo para publicar.\n\n```choices\n{"question":"¿Publico?","options":["Sí, publica","No, espera"]}\n```',
    },
  });
  // A bot with a computer of its own, not a project's chat.
  const gmail = await prisma.bot.create({ data: { name: "GmailBoss", role: "Reads your mail", workspaceId: "ws-default" } });
  const gmailSession = await prisma.botSession.create({ data: { botId: gmail.id, containerName: "g" } });
  await prisma.bot.create({ data: { name: "Idle bot", workspaceId: "ws-default" } });
  await prisma.botRun.create({
    data: { botId: gmail.id, sessionId: gmailSession.id, prompt: "mail", status: "completed", finishedAt: new Date(), result: "3 emails need a reply." },
  });
  mine = { project: project.id, bot: bot.id, conv: conv.id, run: run.id, gmail: gmail.id };
  theirs = { project: other.id };
});

after(() => {
  globalThis.fetch = realFetch;
});

test("the list has one button per conversation and a way home, and a project chat sees only its own", async () => {
  const all = await sessionsView(null);
  assert.equal(all.keyboard[0][0].callback_data, `nx:v:${mine.conv}`);
  assert.match(all.keyboard[0][0].text, /^⚠️ landing · deploy$/);
  assert.equal(all.keyboard.at(-1)![0].callback_data, "nx:h");
  const scoped = await sessionsView(new Set([theirs.project]));
  assert.equal(scoped.text, "No conversations yet.");
});

test("the global chat also lists bots with a computer of their own that have spoken; a project chat never does", async () => {
  const all = await sessionsView(null);
  const labels = all.keyboard.flat().map((b) => b.text);
  assert.ok(labels.includes("✅ 🤖 GmailBoss"));
  assert.ok(!labels.some((l) => l.includes("Idle bot")), "a bot with no runs is not listed");
  assert.ok(all.keyboard.flat().some((b) => b.callback_data === `nx:o:${mine.gmail}`));
  const projectChat = await sessionsView(new Set([mine.project]));
  assert.ok(!projectChat.keyboard.flat().some((b) => b.text.includes("🤖")));
});

test("a bot's detail shows its job and last reply; a project chat cannot open it", async () => {
  const view = (await botDetailView(null, mine.gmail))!;
  assert.match(view.text, /GmailBoss/);
  assert.match(view.text, /Reads your mail/);
  assert.match(view.text, /3 emails need a reply\./);
  assert.match(view.text, new RegExp(`#bot_${mine.gmail}`));
  assert.deepEqual(view.keyboard.flat().map((b) => b.callback_data), [`nx:n:${mine.gmail}`, `nx:o:${mine.gmail}`, "nx:s", "nx:h"]);
  assert.equal(await botDetailView(new Set([mine.project]), mine.gmail), null);
  assert.equal(await botDetailView(null, mine.bot), null, "a project's chat is a conversation, not a bot");
});

test("the detail shows the last reply, turns its choices into buttons and offers message and refresh", async () => {
  const view = (await detailView(null, mine.conv))!;
  assert.match(view.text, /deploy/);
  assert.match(view.text, /waiting for you/);
  assert.match(view.text, /Listo para publicar\./);
  assert.match(view.text, /¿Publico\?/);
  assert.match(view.text, new RegExp(`#conv_${mine.conv}`));
  assert.deepEqual(
    view.keyboard.flat().map((b) => b.callback_data),
    [`nx:c:${mine.run}:0`, `nx:c:${mine.run}:1`, `nx:m:${mine.conv}`, `nx:v:${mine.conv}`, "nx:s", "nx:h"],
  );
  assert.equal(await detailView(new Set([theirs.project]), mine.conv), null);
});

test("projects to ask in, within the chat's scope", async () => {
  assert.equal((await projectsView(null)).keyboard.length, 3);
  const scoped = await projectsView(new Set([mine.project]));
  assert.deepEqual(scoped.keyboard[0][0].callback_data, `nx:a:${mine.bot}`);
});

test("tapping a session edits the message in place; Chat here makes the chat talk to it", async () => {
  calls.length = 0;
  const msg = { message_id: 7, chat: { id: 99 }, text: "old" };
  await handleNavCallback("TOKEN", null, { id: "cb1", data: `nx:v:${mine.conv}`, message: msg });
  // getMe: does this chat have topics (telegram-topics.ts) — here it does not.
  assert.deepEqual(calls.map((c) => c.method).filter((m) => m !== "getMe"), ["editMessageText", "answerCallbackQuery"]);
  assert.equal(calls.find((c) => c.method === "editMessageText")!.body.message_id, 7);

  calls.length = 0;
  await handleNavCallback("TOKEN", null, { id: "cb2", data: `nx:m:${mine.conv}`, message: msg });
  // No forced reply any more: the message is edited to say who the chat talks to.
  assert.ok(!calls.some((c) => c.method === "sendMessage"));
  assert.match(String(calls.find((c) => c.method === "editMessageText")!.body.text), /Chatting with.*landing · deploy/);
  assert.deepEqual(await loadActive(99), { k: "conv", id: mine.conv });
  const home = await homeFor(null, 99);
  assert.match(home.text, /Chatting with <b>landing · deploy<\/b>/);
  assert.equal(home.keyboard[0][0].callback_data, "nx:x");

  calls.length = 0;
  await handleNavCallback("TOKEN", null, { id: "cb2b", data: "nx:x", message: msg });
  assert.equal(await loadActive(99), null);
});

test("writing while chatting sends it to that conversation, with no ack; a conversation marked done drops the target", async () => {
  const chat = 4242;
  await saveActive(chat, { k: "conv", id: mine.conv });
  calls.length = 0;
  const before = await prisma.botRun.count({ where: { conversationId: mine.conv } });
  assert.equal(await sendToActive(null, { k: "conv", id: mine.conv }, "haz el deploy", chat, "TOKEN"), "");
  assert.equal(await prisma.botRun.count({ where: { conversationId: mine.conv } }), before + 1);
  const queued = await prisma.botRun.findFirst({ where: { prompt: "haz el deploy" } });
  assert.ok(queued !== null);
  // Ended, so the relay that waits for its answer stops polling and the test can exit.
  await prisma.botRun.update({ where: { id: queued!.id }, data: { status: "canceled" } });

  // Out of the chat's scope: refused, and the chat stops talking to it.
  const refused = await sendToActive(new Set([theirs.project]), { k: "conv", id: mine.conv }, "x", chat, "TOKEN");
  assert.match(refused, /gone/);
  assert.equal(await loadActive(chat), null);

  const done = await prisma.botConversation.create({ data: { botId: (await prisma.bot.findFirstOrThrow({ where: { projectId: mine.project } })).id, title: "old", settledAt: new Date() } });
  await saveActive(chat, { k: "conv", id: done.id });
  assert.match(await sendToActive(null, { k: "conv", id: done.id }, "x", chat, "TOKEN"), /marked done/);
  assert.equal(await loadActive(chat), null);
});

test("the new buttons parse, ids with an underscore included", () => {
  assert.deepEqual(parseNav("nx:e:abc"), { to: "toggleSandbox", id: "abc" });
  assert.deepEqual(parseNav("nx:d:abc"), { to: "destroy", id: "abc" });
  assert.deepEqual(parseNav("nx:y:abc"), { to: "destroyYes", id: "abc" });
  assert.deepEqual(parseNav("nx:z:proc_06527e37df53"), { to: "stopApp", id: "proc_06527e37df53" });
  assert.deepEqual(parseNav("nx:r:proc_06527e37df53"), { to: "startApp", id: "proc_06527e37df53" });
  assert.deepEqual(parseNav("nx:x"), { to: "stopChat" });
  assert.equal(parseNav("nx:z"), null);
  assert.ok(Buffer.byteLength("nx:z:proc_06527e37df53") <= 64);
});

test("a tap outside the chat's scope is refused and changes nothing", async () => {
  calls.length = 0;
  const msg = { message_id: 8, chat: { id: 99 }, text: "old" };
  await handleNavCallback("TOKEN", new Set([theirs.project]), { id: "cb3", data: `nx:v:${mine.conv}`, message: msg });
  await handleNavCallback("TOKEN", new Set([theirs.project]), { id: "cb5", data: `nx:n:${mine.gmail}`, message: msg });
  await handleNavCallback("TOKEN", new Set([theirs.project]), { id: "cb4", data: `nx:c:${mine.run}:0`, message: msg });
  assert.ok(!calls.some((c) => c.method === "editMessageText" || c.method === "sendMessage"));
  assert.equal(calls.filter((c) => c.method === "answerCallbackQuery").length, 3);
  assert.equal(await prisma.botRun.count({ where: { prompt: "Sí, publica" } }), 0);
});
