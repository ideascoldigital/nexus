import { strict as assert } from "node:assert";
import { after, before, test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
import { findSetting } from "@/lib/workspace";
import { handleUpdate } from "./telegram";
import { createLinkCode } from "./telegram-link";

type Call = { method: string; body: Record<string, unknown> };
const calls: Call[] = [];
const realFetch = globalThis.fetch;

before(() => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ ok: true, result: true }));
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});

const start = (chat: number, arg: string) => ({
  update_id: 1,
  message: { message_id: 1, chat: { id: chat, type: "private" }, text: `/start ${arg}` },
}) as Parameters<typeof handleUpdate>[2];

test("a fresh link code makes the chat the main one, once", async () => {
  calls.length = 0;
  const { code } = await createLinkCode();
  await handleUpdate("tok", new Map(), start(4242, `link_${code}`));
  const row = await findSetting("telegram_chat_id");
  assert.ok(row, "chat id saved");
  assert.ok(calls.some((c) => c.method === "sendMessage" && /Linked/.test(String(c.body.text))));

  calls.length = 0;
  await handleUpdate("tok", new Map(), start(9999, `link_${code}`));
  assert.ok(calls.some((c) => /expired or was already used/.test(String(c.body.text))));
  assert.ok(!calls.some((c) => /Linked/.test(String(c.body.text))));
});

test("a made-up code links nothing", async () => {
  calls.length = 0;
  await handleUpdate("tok", new Map(), start(7777, "link_nope"));
  assert.ok(calls.some((c) => /expired or was already used/.test(String(c.body.text))));
});

