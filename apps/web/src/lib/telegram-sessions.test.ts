import { strict as assert } from "node:assert";
import { test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";

import { BOT_COMMANDS, redactToken } from "./telegram";
import { TAG_ASK, TAG_BOT, TAG_CONV, choiceButtons, clipReply, homeView, parseAsk, parseNav, sessionIcon, sessionState } from "./telegram-sessions";

test("/ask takes a project (quoted when it has spaces) and the rest as the prompt", () => {
  assert.deepEqual(parseAsk("/ask acme fix the login"), { project: "acme", prompt: "fix the login" });
  assert.deepEqual(parseAsk('/ask@nexus_bot "my app" run tests\nthen lint'), { project: "my app", prompt: "run tests\nthen lint" });
  assert.equal(parseAsk("/ask acme"), null);
  assert.equal(parseAsk("/ask"), null);
});

test("the tags are found in the messages that carry them", () => {
  assert.equal("✅ Title\nacme · host\n#conv_cmy1abc9".match(TAG_CONV)?.[1], "cmy1abc9");
  assert.equal("✍️ What should I do in acme?\n\n#ask_cmbot42".match(TAG_ASK)?.[1], "cmbot42");
  assert.equal("💬 Message for GmailBoss\n\n#bot_cmbot7".match(TAG_BOT)?.[1], "cmbot7");
});

test("icon and state follow the last run, and a reply that asks for you is flagged", () => {
  assert.equal(sessionIcon(null), "💤");
  assert.equal(sessionIcon({ status: "running" }), "⏳");
  assert.equal(sessionIcon({ status: "error" }), "❌");
  assert.equal(sessionIcon({ status: "completed" }), "✅");
  assert.equal(sessionIcon({ status: "completed", needsInput: true }), "⚠️");
  assert.equal(sessionState({ status: "completed", needsInput: true }), "waiting for you");
  assert.equal(sessionState({ status: "queued" }), "working");
});

test("long replies are cut", () => {
  assert.equal(clipReply("a".repeat(5000)).length, 3500);
  assert.equal(clipReply("  hi "), "hi");
});

test("a button carries what it needs in 64 bytes, and nothing else is accepted", () => {
  assert.deepEqual(parseNav("nx:s"), { to: "sessions" });
  assert.deepEqual(parseNav("nx:v:cmy26jc480003tos4uiyv0qgr"), { to: "view", id: "cmy26jc480003tos4uiyv0qgr" });
  assert.deepEqual(parseNav("nx:c:cmrun123:2"), { to: "choice", id: "cmrun123", index: 2 });
  assert.deepEqual(parseNav("nx:o:cmbot7"), { to: "bot", id: "cmbot7" });
  assert.deepEqual(parseNav("nx:n:cmbot7"), { to: "messageBot", id: "cmbot7" });
  assert.equal(parseNav("nx:v"), null);
  assert.equal(parseNav("ap:t:cmrun123:4:s"), null);
  assert.equal(parseNav(undefined), null);
  const longest = choiceButtons("c".repeat(25), ["x".repeat(80)])[0][0];
  assert.ok(Buffer.byteLength(longest.callback_data) <= 64);
  assert.ok(longest.text.length <= 40);
});

test("choices become one button each", () => {
  const rows = choiceButtons("cmrun1", ["Yes", "No"]);
  assert.deepEqual(rows.map((r) => r[0].callback_data), ["nx:c:cmrun1:0", "nx:c:cmrun1:1"]);
});

test("the home says whose chat this is, and offers the four places", () => {
  const global = homeView(null);
  assert.match(global.text, /every project/);
  assert.deepEqual(global.keyboard.flat().map((b) => b.callback_data), ["nx:s", "nx:p", "nx:t", "nx:b"]);
  assert.match(homeView(new Set(["p1"])).text, /one project's: just write here/);
  assert.match(homeView(new Set(["bot:b1"])).text, /one bot's: just write here/);
});

test("a bot token never reaches a log line", () => {
  const url = "https://api.telegram.org/bot123456789:AAE-xyz_123/getUpdates";
  assert.equal(redactToken(`ECONNRESET path: '${url}'`), "ECONNRESET path: 'https://api.telegram.org/bot***/getUpdates'");
  assert.equal(redactToken("nothing to hide"), "nothing to hide");
});

test("the menu offers every command the bot understands, with a description", () => {
  assert.deepEqual(BOT_COMMANDS.map((c) => c.command), ["sessions", "ask", "tasks", "sandboxes", "help"]);
  for (const c of BOT_COMMANDS) assert.ok(c.description.length > 0 && c.description.length <= 256);
});
