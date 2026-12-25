import { strict as assert } from "node:assert";
import { test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";

import { TAG_CONV, clipReply, parseAsk, sessionIcon } from "./telegram-sessions";

test("/ask takes a project (quoted when it has spaces) and the rest as the prompt", () => {
  assert.deepEqual(parseAsk("/ask acme fix the login"), { project: "acme", prompt: "fix the login" });
  assert.deepEqual(parseAsk('/ask@nexus_bot "my app" run tests\nthen lint'), { project: "my app", prompt: "run tests\nthen lint" });
  assert.equal(parseAsk("/ask acme"), null);
  assert.equal(parseAsk("/ask"), null);
});

test("the conversation tag is found in a session message", () => {
  assert.equal("✅ Title\nacme · host\n#conv_cmy1abc9".match(TAG_CONV)?.[1], "cmy1abc9");
});

test("icons follow the last run", () => {
  assert.equal(sessionIcon(null), "💤");
  assert.equal(sessionIcon({ status: "running", error: null }), "⏳");
  assert.equal(sessionIcon({ status: "error", error: "x" }), "❌");
  assert.equal(sessionIcon({ status: "completed", error: null }), "✅");
});

test("long replies are cut", () => {
  assert.equal(clipReply("a".repeat(5000)).length, 3500);
  assert.equal(clipReply("  hi "), "hi");
});

import { BOT_COMMANDS, redactToken } from "./telegram";

test("a bot token never reaches a log line", () => {
  const url = "https://api.telegram.org/bot123456789:AAE-xyz_123/getUpdates";
  assert.equal(redactToken(`ECONNRESET path: '${url}'`), "ECONNRESET path: 'https://api.telegram.org/bot***/getUpdates'");
  assert.equal(redactToken("nothing to hide"), "nothing to hide");
});

test("the menu offers every command the bot understands, with a description", () => {
  assert.deepEqual(BOT_COMMANDS.map((c) => c.command), ["sessions", "ask", "tasks", "sandboxes", "help"]);
  for (const c of BOT_COMMANDS) assert.ok(c.description.length > 0 && c.description.length <= 256);
});
