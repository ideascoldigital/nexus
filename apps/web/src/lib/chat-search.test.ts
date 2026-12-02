import assert from "node:assert/strict";
import { test } from "node:test";

import { chatHits, plainText, snippetAround } from "./chat-search";

test("plainText drops markdown, code blocks and NEEDS_INPUT", () => {
  assert.equal(plainText("NEEDS_INPUT: **Hola** `x`\n```js\nconst a\n```\n[link](https://a.b)"), "Hola x link");
});

test("snippetAround finds the match case-insensitively and marks cuts", () => {
  const text = `${"a ".repeat(100)}la Factura de octubre ${"b ".repeat(100)}`;
  const s = snippetAround(text, "factura", 40);
  assert.ok(s);
  assert.match(s!, /Factura/);
  assert.ok(s!.startsWith("…") && s!.endsWith("…"));
  assert.ok(s!.length <= 42);
  assert.equal(snippetAround("nothing here", "factura"), null);
  assert.equal(snippetAround("short factura", "factura"), "short factura");
});

test("chatHits prefers the reply, falls back to the prompt, and stops at the limit", () => {
  const at = new Date("2026-12-01T10:00:00Z");
  const row = (id: string, prompt: string, result: string | null) => ({
    id,
    botId: "b1",
    prompt,
    result,
    createdAt: at,
    finishedAt: null,
    bot: { name: "Ana" },
  });
  const hits = chatHits(
    [row("r1", "busca la factura", "Encontré la factura"), row("r2", "la factura otra vez", null), row("r3", "nada", "nada")],
    "factura",
  );
  assert.deepEqual(
    hits.map((h) => [h.runId, h.from]),
    [["r1", "bot"], ["r2", "you"]],
  );
  assert.equal(hits[0].botName, "Ana");
  assert.equal(chatHits([row("a", "factura", null), row("b", "factura", null)], "factura", 1).length, 1);
});
