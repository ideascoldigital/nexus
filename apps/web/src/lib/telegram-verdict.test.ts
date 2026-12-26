import assert from "node:assert/strict";
import { after, before, test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
import { prisma } from "@nexux/db";

import { handleUpdate, type TelegramUpdate } from "./telegram";
import { LOOSE_TTL_MS, OPEN_TTL_MS, forgetOpen, openFor, parseOpen, pickOpen, rememberOpen, verdictOf, type OpenApproval } from "./telegram-verdict";

test("only exact yes/no words are a verdict", () => {
  for (const w of ["sí", "Si", "  SÍ!  ", "yes", "aprobar", "dale"]) assert.equal(verdictOf(w), "yes", w);
  for (const w of ["no", "No.", "rechazar", "cancelar"]) assert.equal(verdictOf(w), "no", w);
  for (const w of ["sí pero cambia el título", "no sé", "ok", "tal vez", "", "/start", "si quieres"]) assert.equal(verdictOf(w), null, w);
});

const entry = (m: number, at: number, chat = "1"): OpenApproval => ({ m, chat, y: `ap:t:r:${m}:s`, n: `ap:t:r:${m}:d`, at, label: `c${m}` });

test("a stored list drops junk and expired cards", () => {
  const now = 10_000_000_000;
  const list = [entry(1, now - 1000), entry(2, now - OPEN_TTL_MS - 1), { m: "x" }];
  assert.deepEqual(parseOpen(JSON.stringify(list), now).map((e) => e.m), [1]);
  assert.deepEqual(parseOpen("not json", now), []);
});

test("a reply picks its own card; a bare word picks the newest, only if recent", () => {
  const now = 10_000_000_000;
  const list = [entry(1, now - 5000), entry(2, now - 1000), entry(3, now - 1000, "other")];
  assert.equal(pickOpen(list, "1", 1, now)?.m, 1);
  assert.equal(pickOpen(list, "1", 99, now), null);
  assert.equal(pickOpen(list, "1", undefined, now)?.m, 2);
  assert.equal(pickOpen([entry(1, now - LOOSE_TTL_MS - 1)], "1", undefined, now), null);
  assert.equal(pickOpen([entry(1, now - LOOSE_TTL_MS - 1)], "1", 1, now)?.m, 1);
});

type Call = { method: string; body: Record<string, unknown> };
const calls: Call[] = [];
const realFetch = globalThis.fetch;
let confirmTap = { bot: "", action: "" };

before(async () => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ ok: true, result: true }));
  }) as typeof fetch;
  await prisma.settings.create({ data: { key: "telegram_chat_id", value: "555", provider: "telegram", isActive: true } });
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  const bot = await prisma.bot.create({ data: { name: "landing chat", kind: "nexus", workspaceId: "ws-default" } });
  confirmTap = { bot: bot.id, action: "act_missing" };
});
after(() => {
  globalThis.fetch = realFetch;
});

const say = (chat: number, text: string, replyTo?: number) =>
  ({
    update_id: 1,
    message: { message_id: 50, chat: { id: chat }, text, ...(replyTo ? { reply_to_message: { message_id: replyTo, text: "card" } } : {}) },
  }) as TelegramUpdate;

test("a bare 'no' in the main chat settles the open card, takes its buttons off and says which", async () => {
  await rememberOpen({ m: 77, chat: "555", y: `ap:c:${confirmTap.bot}:${confirmTap.action}:a`, n: `ap:c:${confirmTap.bot}:${confirmTap.action}:c`, at: Date.now(), label: "landing · publicar" });
  await rememberOpen({ m: 78, chat: "555", y: "ap:c:x:y:a", n: "ap:c:x:y:c", at: Date.now() - 60_000, label: "older" });
  calls.length = 0;
  const routes = new Map([["555", null]]);
  await handleUpdate("tok", routes, say(555, "no"));
  const reply = calls.find((c) => c.method === "sendMessage");
  assert.ok(reply, "a reply was sent");
  assert.match(String(reply.body.text), /landing · publicar/);
  assert.match(String(reply.body.text), /❌ Cancelado/);
  assert.match(String(reply.body.text), /1 más esperan/);
  assert.ok(calls.some((c) => c.method === "editMessageReplyMarkup" && c.body.message_id === 77), "buttons taken off");
  // Settled: it no longer takes a verdict; the older card is next.
  assert.equal((await openFor("555")).pick?.m, 78);
});

test("a word is ignored in a chat that is not the main one, or when nothing waits", async () => {
  calls.length = 0;
  await handleUpdate("tok", new Map([["555", new Set(["p1"])]]), say(555, "sí"));
  assert.ok(!calls.some((c) => /Confirmado|Enviado|Descartado/.test(String(c.body.text ?? ""))));
  await forgetOpen("555", 78);
  assert.equal((await openFor("555")).pick, null);
});
