import assert from "node:assert/strict";
import { test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
import {
  PHONE_GAP_MS,
  _held,
  _resetPresence,
  awayFrom,
  decide,
  parseAwayMinutes,
  parseIdleMs,
  parseLocked,
  parseMode,
  telegramGate,
} from "./telegram-presence";

const MIN = 60_000;
const base = { now: 10 * MIN, locked: false, lastTelegramAt: null, awayAfterMs: 3 * MIN, watching: false };

test("idle time and the screen lock are read from ioreg", () => {
  assert.equal(parseIdleMs('    | |     "HIDIdleTime" = 127482192583\n'), 127482);
  assert.equal(parseIdleMs("nothing here"), null);
  assert.equal(parseLocked("<key>CGSSessionScreenIsLocked</key>\n\t\t\t<true/>"), true);
  assert.equal(parseLocked("<key>kCGSSessionOnConsoleKey</key>\n<true/>"), false);
});

test("a window left open is not presence: only keyboard and mouse count", () => {
  // Nexus in front, but nobody touched the Mac for 5 minutes: away.
  assert.equal(awayFrom({ ...base, idleMs: 5 * MIN, watching: true }), true);
  assert.equal(awayFrom({ ...base, idleMs: 20_000 }), false);
  assert.equal(awayFrom({ ...base, idleMs: 3 * MIN }), true);
});

test("a locked screen is away at once", () => {
  assert.equal(awayFrom({ ...base, idleMs: 1_000, locked: true }), true);
});

test("writing in Telegram well after the last keystroke means the phone", () => {
  const lastInput = base.now - 60_000;
  assert.equal(awayFrom({ ...base, idleMs: 60_000, lastTelegramAt: lastInput + PHONE_GAP_MS }), true);
  // Telegram Desktop on this Mac: the message follows the keystrokes at once.
  assert.equal(awayFrom({ ...base, idleMs: 60_000, lastTelegramAt: lastInput + 2_000 }), false);
});

test("not a Mac: a focused Nexus window is the only sign of being there", () => {
  assert.equal(awayFrom({ ...base, idleMs: null, watching: true }), false);
  assert.equal(awayFrom({ ...base, idleMs: null, watching: false }), true);
});

test("settings fall back to away mode and 3 minutes", () => {
  assert.equal(parseMode(null), "away");
  assert.equal(parseMode("always"), "always");
  assert.equal(parseMode("never"), "never");
  assert.equal(parseMode("x"), "away");
  assert.equal(parseAwayMinutes(null), 3);
  assert.equal(parseAwayMinutes("10"), 10);
  assert.equal(parseAwayMinutes("0"), 3);
  assert.equal(parseAwayMinutes("abc"), 3);
});

test("at the Mac: news is dropped, what waits for you is held", () => {
  assert.equal(decide("away", "info", false), "drop");
  assert.equal(decide("away", "needs", false), "hold");
  assert.equal(decide("away", "info", true), "send");
  assert.equal(decide("always", "info", false), "send");
  assert.equal(decide("never", "needs", true), "drop");
});

test("the gate sends, holds once per key, or drops by the setting", async () => {
  const { prisma } = await import("@nexux/db");
  _resetPresence();
  let sent = 0;
  const send = async () => void sent++;
  await prisma.settings.upsert({ where: { key: "telegram_notify" }, update: { value: "always", isActive: true }, create: { key: "telegram_notify", value: "always" } });
  await telegramGate("info", "a", send);
  assert.equal(sent, 1);
  await prisma.settings.update({ where: { key: "telegram_notify" }, data: { value: "never" } });
  await telegramGate("needs", "b", send);
  assert.equal(sent, 1);
  assert.equal(_held().size, 0);
  await prisma.settings.deleteMany({ where: { key: "telegram_notify" } });
  _resetPresence();
});
