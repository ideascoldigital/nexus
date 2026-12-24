import assert from "node:assert/strict";
import { test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";

import { mailText, parseTap, touchText } from "./telegram-approvals";

test("parseTap reads each button this module writes", () => {
  assert.deepEqual(parseTap("ap:t:cmrun123:4:s"), { kind: "touch", runId: "cmrun123", index: 4, act: "send" });
  assert.deepEqual(parseTap("ap:t:cmrun123:*:s"), { kind: "touch", runId: "cmrun123", index: "all", act: "send" });
  assert.deepEqual(parseTap("ap:t:cmrun123:0:d"), { kind: "touch", runId: "cmrun123", index: 0, act: "discard" });
  assert.deepEqual(parseTap("ap:m:cmrun123:2:r"), { kind: "mail", runId: "cmrun123", index: 2, act: "draft" });
  assert.deepEqual(parseTap("ap:c:cmbot1:act_ab12:a"), { kind: "confirm", botId: "cmbot1", actionId: "act_ab12", act: "approve" });
  assert.deepEqual(parseTap("ap:c:cmbot1:act_ab12:c"), { kind: "confirm", botId: "cmbot1", actionId: "act_ab12", act: "cancel" });
});

test("parseTap refuses what is not a button of ours or has a wrong action", () => {
  for (const bad of [undefined, "", "hello", "ap:x:a:1:s", "ap:t:a:1:r", "ap:m:a:1:x", "ap:c:a:b:s", "ap:t:a:abc:s", "ap:t:a:123:s"]) {
    assert.equal(parseTap(bad), null, String(bad));
  }
});

test("a button fits Telegram's 64 bytes with real ids", () => {
  const id = "c".repeat(25);
  assert.ok(`ap:m:${id}:99:r`.length <= 64);
  assert.ok(`ap:c:${id}:act_${"f".repeat(12)}:a`.length <= 64);
});

test("cards are HTML-escaped and trimmed for the phone", () => {
  const t = touchText("Redactor <b>", { channel: "whatsapp-web", to: "+57 300", text: "Hola <script>", prospect: "A&B", touch: 1, of: 3 });
  assert.match(t, /Redactor &lt;b&gt;/);
  assert.match(t, /A&amp;B/);
  assert.match(t, /toque 1\/3/);
  assert.doesNotMatch(t, /<script>/);
  const m = mailText("Bot", { to: "a@b.co", subject: "", body: "x".repeat(5000) });
  assert.match(m, /\(sin asunto\)/);
  assert.ok(m.length < 3200);
});
