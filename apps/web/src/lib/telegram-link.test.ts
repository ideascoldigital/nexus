import assert from "node:assert/strict";
import { test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
import { prisma } from "@nexux/db";

import { codeFromStart, consumeLinkCode, createLinkCode, LINK_TTL_MS, linkChat, parseStored } from "./telegram-link";

test("the start argument gives the code, and nothing else does", () => {
  const code = "A".repeat(24);
  assert.equal(codeFromStart(`link_${code}`), code);
  for (const bad of [undefined, "", code, "link_", "link_short", `link_${code}!`, `proj_${code}`, `link_${"A".repeat(65)}`]) {
    assert.equal(codeFromStart(bad), null);
  }
});

test("a stored code is read back until it expires", () => {
  const raw = JSON.stringify({ code: "x".repeat(24), expiresAt: 1000 });
  assert.deepEqual(parseStored(raw, 999), { code: "x".repeat(24), expiresAt: 1000 });
  assert.equal(parseStored(raw, 1000), null);
  assert.equal(parseStored("nope", 0), null);
  assert.equal(parseStored(null, 0), null);
});

test("a code works once, not after it expires, and a wrong one changes nothing", async () => {
  const a = await createLinkCode();
  assert.equal(await consumeLinkCode("wrong".padEnd(24, "x")), false);
  assert.equal(await consumeLinkCode(a.code), true, "the real code still works after a wrong guess");
  assert.equal(await consumeLinkCode(a.code), false, "used once");

  const b = await createLinkCode(Date.now() - LINK_TTL_MS - 1000);
  assert.equal(await consumeLinkCode(b.code), false, "expired");

  // A new code replaces the old one.
  const c = await createLinkCode();
  const d = await createLinkCode();
  assert.equal(await consumeLinkCode(c.code), false);
  assert.equal(await consumeLinkCode(d.code), true);
});

test("linking saves the chat as the main one, and updates one saved from another workspace", async () => {
  await prisma.settings.create({ data: { key: "ws:other:telegram_chat_id", value: "111" } });
  await linkChat(1356322025);
  assert.equal((await prisma.settings.findUniqueOrThrow({ where: { key: "telegram_chat_id" } })).value, "1356322025");
  assert.equal((await prisma.settings.findUniqueOrThrow({ where: { key: "ws:other:telegram_chat_id" } })).value, "1356322025");
  await linkChat(-100123);
  assert.equal((await prisma.settings.findUniqueOrThrow({ where: { key: "telegram_chat_id" } })).value, "-100123");
});
