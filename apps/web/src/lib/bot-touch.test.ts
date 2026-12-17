import assert from "node:assert/strict";
import test from "node:test";

import { dueTouches, parseTouchBlocks, parseTouchState, renderTouchPrompt, toTouchDraft, touchForClaude, touchRun, type TouchDraft } from "./bot-touch";

const block = (d: unknown) => "```touch\n" + JSON.stringify(d) + "\n```";
const base = { channel: "whatsapp-web", to: "+573100000000", prospect: "Colegio San José", text: "Buenos días." };

test("touch blocks come out of the reply, one draft each", () => {
  const reply = ["Te dejo 2 para aprobar.", block({ ...base, touch: 2, of: 4 }), block({ ...base, to: "+573111111111" })].join("\n\n");
  const { body, touches } = parseTouchBlocks(reply);
  assert.equal(body, "Te dejo 2 para aprobar.");
  assert.equal(touches.length, 2);
  assert.equal(touches[0]!.touch, 2);
  assert.equal(touches[1]!.to, "+573111111111");
});

test("a draft without a known channel, a recipient or text is dropped", () => {
  assert.equal(toTouchDraft({ ...base, channel: "carrier-pigeon" }), null);
  assert.equal(toTouchDraft({ ...base, to: "  " }), null);
  assert.equal(toTouchDraft({ ...base, text: "\n  \n" }), null);
  assert.equal(toTouchDraft("nope"), null);
  assert.equal(parseTouchBlocks("```touch\nnot json\n```").touches.length, 0);
});

test("empty extras are dropped and numbers are bounded", () => {
  const t = toTouchDraft({ ...base, prospect: "  ", touch: 0, of: 999, previous: "", review: " Ana: quité el eslogan. " });
  assert.deepEqual(t, { channel: "whatsapp-web", to: "+573100000000", text: "Buenos días.", review: "Ana: quité el eslogan." });
});

test("the approval round-trips through the run prompt", () => {
  const touch = { ...base, touch: 2, of: 4, previous: "Toque 1: presentación. Sin respuesta." };
  const prompt = renderTouchPrompt({ sourceRunId: "run_1", index: 0, touch });
  assert.match(prompt, /^\[nexux:touch:run_1:0:whatsapp-web\] Colegio San José\n/);
  const back = touchRun(prompt);
  assert.deepEqual(back, { sourceRunId: "run_1", index: 0, touch });
  assert.equal(touchRun("hola"), null);
  assert.equal(touchRun("[nexux:touch:run_1:0:whatsapp-web] x\nnot json"), null);
});

test("a browser channel is told to check for a duplicate and to stop on a captcha", () => {
  const s = touchForClaude({ ...base, text: "Buenos días." });
  assert.match(s, /web\.whatsapp\.com/);
  assert.match(s, /do NOT send it again/);
  assert.match(s, /captcha/);
  assert.match(s, /Toques tab/);
  assert.match(s, /don't reword it/);
});

test("an API channel is told not to rewrite its way around a refusal", () => {
  const s = touchForClaude({ ...base, channel: "simplifybot", text: "Buenos días." });
  assert.match(s, /Simplifybot/);
  assert.match(s, /do not rewrite it to get around that/);
  assert.doesNotMatch(s, /captcha/);
});

test("a bad state blob reads as empty", () => {
  assert.deepEqual(parseTouchState(null), {});
  assert.deepEqual(parseTouchState("["), {});
  assert.deepEqual(parseTouchState('{"0":{"status":"discarded"}}'), { 0: { status: "discarded" } });
});

test("the page to open comes from the channel, never from a branch on its id", () => {
  // It was a ternary once: any third browser channel fell through to WhatsApp.
  const wa = touchForClaude({ channel: "whatsapp-web", to: "+573100000000", text: "Hola" } as TouchDraft);
  assert.match(wa, /https:\/\/web\.whatsapp\.com/);
  const tg = touchForClaude({ channel: "telegram-web", to: "@alguien", text: "Hola" } as TouchDraft);
  assert.match(tg, /https:\/\/web\.telegram\.org/);
  assert.doesNotMatch(tg, /whatsapp/i, "a Telegram send must never mention WhatsApp");
});

test("a batch's touches are handed over when due, oldest first, the rest left alone", () => {
  const t = { ...base };
  const state = {
    0: { status: "scheduled" as const, touch: t, at: "2026-12-17T15:10:00.000Z" },
    1: { status: "scheduled" as const, touch: t, at: "2026-12-17T15:05:00.000Z" },
    2: { status: "scheduled" as const, touch: t, at: "2026-12-17T16:00:00.000Z" },
    3: { status: "discarded" as const },
    4: { status: "scheduled" as const, touch: t, at: "not a date" },
  };
  const due = dueTouches(state, new Date("2026-12-17T15:30:00.000Z"));
  assert.deepEqual(due.map((d) => d.index), [1, 0]);
  assert.deepEqual(dueTouches({}, new Date()), []);
});
