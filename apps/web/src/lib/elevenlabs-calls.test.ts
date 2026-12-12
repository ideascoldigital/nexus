import assert from "node:assert/strict";
import test from "node:test";

import { callChannelProblem, callRequest, callVariables, CALL_COOLDOWN_MS, eventOf, shouldCall } from "./elevenlabs-calls";

const t0 = new Date("2026-12-11T10:00:00Z");
const run = (over: Partial<Parameters<typeof shouldCall>[1]> = {}) => ({
  status: "completed",
  needsInput: false,
  startedAt: t0,
  finishedAt: new Date(t0.getTime() + 5 * 60_000),
  durationMs: null,
  ...over,
});

test("which event a run is: finished, needs the user, failed — a canceled one is none", () => {
  assert.equal(eventOf({ status: "completed", needsInput: false }), "finished");
  assert.equal(eventOf({ status: "completed", needsInput: true }), "needs_input");
  assert.equal(eventOf({ status: "error", needsInput: false }), "failed");
  assert.equal(eventOf({ status: "canceled", needsInput: false }), null);
});

test("a call only for long enough tasks, with the event on, and not right after another call", () => {
  const now = Date.now();
  assert.deepEqual(shouldCall({}, run(), null, now), { call: true, event: "finished" });
  // Quick reply: read in the chat. Under the 2-minute default, by recorded duration first.
  assert.equal(shouldCall({}, run({ durationMs: 30_000 }), null, now).call, false);
  assert.equal(shouldCall({ minMinutes: "0" }, run({ durationMs: 30_000 }), null, now).call, true);
  assert.equal(shouldCall({ minMinutes: "10" }, run(), null, now).call, false);
  assert.equal(shouldCall({ onFinished: "false" }, run(), null, now).call, false);
  assert.deepEqual(shouldCall({ onFinished: "false" }, run({ needsInput: true }), null, now), { call: true, event: "needs_input" });
  assert.deepEqual(shouldCall({}, run({ status: "error" }), null, now), { call: true, event: "failed" });
  assert.equal(shouldCall({ onFailed: "false" }, run({ status: "error" }), null, now).call, false);
  assert.deepEqual(shouldCall({}, run(), now - 60_000, now), { call: false, reason: "called recently" });
  assert.equal(shouldCall({}, run(), now - CALL_COOLDOWN_MS, now).call, true);
  // No way to tell how long it took: no call (unless every run calls).
  assert.equal(shouldCall({}, run({ startedAt: null }), null, now).call, false);
});

test("what the agent is told, short and on one line", () => {
  const v = callVariables({ botName: "SEO", projectName: "ideascol", event: "needs_input", summary: "Revisa\n\nel informe ".repeat(100) });
  assert.equal(v.nexus_bot, "SEO");
  assert.equal(v.nexus_project, "ideascol");
  assert.equal(v.nexus_event, "needs your help");
  assert.equal(v.nexus_event_es, "necesita tu ayuda");
  assert.ok(v.nexus_summary.length <= 600);
  assert.doesNotMatch(v.nexus_summary, /\n/);
});

test("a phone call through Twilio, or a WhatsApp call with its permission template", () => {
  const ctx = { botName: "SEO", event: "finished" as const, summary: "Listo" };
  const phone = callRequest({ agentId: "agent_1", phoneNumberId: "phnum_9", toNumber: "+57 300 123 4567" }, ctx, "https://x");
  assert.equal(phone.url, "https://x/v1/convai/twilio/outbound-call");
  assert.deepEqual(phone.body, {
    agent_id: "agent_1",
    agent_phone_number_id: "phnum_9",
    to_number: "+573001234567",
    conversation_initiation_client_data: { dynamic_variables: callVariables(ctx) },
  });
  const wa = callRequest(
    { agentId: "agent_1", viaWhatsapp: "true", whatsappPhoneNumberId: "5240", whatsappUserId: "+57 300 123 4567", whatsappTemplate: "call_permission" },
    ctx,
    "https://x",
  );
  assert.equal(wa.url, "https://x/v1/convai/whatsapp/outbound-call");
  assert.equal(wa.body.whatsapp_user_id, "573001234567");
  assert.equal(wa.body.whatsapp_call_permission_request_template_name, "call_permission");
  assert.equal(wa.body.whatsapp_call_permission_request_template_language_code, "es");
});

test("saving checks the chosen channel has what it needs", () => {
  assert.match(callChannelProblem({})!, /phone number ID/);
  assert.match(callChannelProblem({ phoneNumberId: "phnum_1" })!, /your phone number/);
  assert.equal(callChannelProblem({ phoneNumberId: "phnum_1", toNumber: "+573001234567" }), null);
  assert.match(callChannelProblem({ viaWhatsapp: "true" })!, /WhatsApp phone number ID/);
  assert.match(callChannelProblem({ viaWhatsapp: "true", whatsappPhoneNumberId: "1", whatsappUserId: "57" })!, /template/);
  assert.equal(callChannelProblem({ viaWhatsapp: "true", whatsappPhoneNumberId: "1", whatsappUserId: "57", whatsappTemplate: "t" }), null);
});
