import assert from "node:assert/strict";
import test from "node:test";

import {
  agentSignature,
  agentSpec,
  CALL_COOLDOWN_MS,
  callRequest,
  callVariables,
  eventOf,
  pickPhoneNumber,
  readAgents,
  shouldAnnounce,
  voiceChoices,
  voiceSampleText,
} from "./elevenlabs-calls";
import { connectorById, validateConnectorValues } from "./connectors";

const t0 = new Date("2026-12-11T10:00:00Z");
const run = (over: Partial<Parameters<typeof shouldAnnounce>[1]> = {}) => ({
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

test("announced only for long enough tasks, with the event on, and not right after the last one", () => {
  const now = Date.now();
  assert.deepEqual(shouldAnnounce({}, run(), null, now), { ok: true, event: "finished" });
  assert.equal(shouldAnnounce({}, run({ durationMs: 30_000 }), null, now).ok, false);
  assert.equal(shouldAnnounce({ minMinutes: "0" }, run({ durationMs: 30_000 }), null, now).ok, true);
  assert.equal(shouldAnnounce({ minMinutes: "" }, run({ durationMs: 30_000 }), null, now).ok, false);
  assert.equal(shouldAnnounce({ minMinutes: "10" }, run(), null, now).ok, false);
  assert.equal(shouldAnnounce({ onFinished: "false" }, run(), null, now).ok, false);
  assert.deepEqual(shouldAnnounce({ onFinished: "false" }, run({ needsInput: true }), null, now), { ok: true, event: "needs_input" });
  assert.deepEqual(shouldAnnounce({}, run({ status: "error" }), null, now), { ok: true, event: "failed" });
  assert.equal(shouldAnnounce({ onFailed: "false" }, run({ status: "error" }), null, now).ok, false);
  assert.equal(shouldAnnounce({}, run(), now - 60_000, now).ok, false);
  assert.equal(shouldAnnounce({}, run(), now - CALL_COOLDOWN_MS, now).ok, true);
  assert.equal(shouldAnnounce({}, run(), now - 60_000, now, 30_000).ok, true);
  assert.equal(shouldAnnounce({}, run({ startedAt: null }), null, now).ok, false);
});

test("what the agent is told, short and on one line", () => {
  const v = callVariables({ botName: "SEO", projectName: null, event: "needs_input", summary: "Revisa\n\nel informe ".repeat(100) });
  assert.equal(v.nexus_bot, "SEO");
  assert.equal(v.nexus_project, "-");
  assert.equal(v.nexus_event_es, "necesita tu ayuda");
  assert.ok(v.nexus_summary.length <= 600);
  assert.doesNotMatch(v.nexus_summary, /\n/);
});

test("each bot's agent speaks as the bot, in the chosen language, and opens with what happened", () => {
  const es = agentSpec("SEO", {}) as { name: string; conversation_config: { agent: { first_message: string; language: string; prompt: { prompt: string } }; tts: Record<string, string> } };
  assert.equal(es.name, "Nexus · SEO");
  assert.equal(es.conversation_config.agent.language, "es");
  assert.match(es.conversation_config.agent.first_message, /^Hola, soy SEO, de Nexus\. \{\{nexus_event_es\}\}: \{\{nexus_summary\}\}$/);
  assert.match(es.conversation_config.agent.prompt.prompt, /Speak Spanish/);
  assert.equal(es.conversation_config.tts.model_id, "eleven_flash_v2_5");
  assert.equal(es.conversation_config.tts.voice_id, undefined);
  const en = agentSpec("Ads", { language: "en", voiceId: "v1" }) as typeof es;
  assert.match(en.conversation_config.agent.first_message, /^Hi, it's Ads from Nexus/);
  assert.equal(en.conversation_config.tts.voice_id, "v1");
  // Renamed bot or another voice: the agent is updated.
  assert.notEqual(agentSignature("SEO", {}), agentSignature("SEO 2", {}));
  assert.notEqual(agentSignature("SEO", {}), agentSignature("SEO", { voiceId: "v1" }));
});

test("the number to call from: the chosen one, else the first that can call", () => {
  const list = [
    { phone_number_id: "phnum_x", provider: "exotel", phone_number: "+911" },
    { phone_number_id: "phnum_a", provider: "twilio", phone_number: "+1 555 0100" },
    { phone_number_id: "phnum_b", provider: "sip_trunk", phone_number: "+57 601 000" },
  ];
  assert.equal((pickPhoneNumber(list) as { phone_number_id: string }).phone_number_id, "phnum_a");
  assert.equal((pickPhoneNumber(list, "phnum_b") as { phone_number_id: string }).phone_number_id, "phnum_b");
  assert.equal((pickPhoneNumber(list, "+57601000") as { phone_number_id: string }).phone_number_id, "phnum_b");
  assert.match(pickPhoneNumber([], undefined) as string, /Import one/);
});

test("the call goes through Twilio or the SIP trunk, by the number's provider", () => {
  const ctx = { botName: "SEO", event: "finished" as const, summary: "Listo" };
  const tw = callRequest({ phone_number_id: "phnum_a", provider: "twilio" }, "agent_1", "+57 300 123 4567", ctx, "https://x");
  assert.equal(tw.url, "https://x/v1/convai/twilio/outbound-call");
  assert.deepEqual(tw.body, {
    agent_id: "agent_1",
    agent_phone_number_id: "phnum_a",
    to_number: "+573001234567",
    conversation_initiation_client_data: { dynamic_variables: callVariables(ctx) },
  });
  assert.equal(callRequest({ phone_number_id: "p", provider: "sip_trunk" }, "a", "1", ctx, "https://x").url, "https://x/v1/convai/sip-trunk/outbound-call");
});

test("the agents map survives bad state", () => {
  assert.deepEqual(readAgents({}), {});
  assert.deepEqual(readAgents({ _agents: "nope" }), {});
  assert.deepEqual(readAgents({ _agents: '{"b1":{"agentId":"agent_1","sig":"s"}}' }), { b1: { agentId: "agent_1", sig: "s" } });
});

test("the voice picker: name first, then what is known about it; mine marked", () => {
  const raw = {
    voices: [
      { voice_id: "v2", name: "Sarah", category: "premade", labels: { gender: "female", accent: "american", age: "young" } },
      { voice_id: "v1", name: "Ana", category: "cloned", labels: {} },
      { name: "no id" },
    ],
  };
  assert.deepEqual(voiceChoices(raw), [
    { id: "v1", name: "Ana", description: "yours" },
    { id: "v2", name: "Sarah", description: "female · american · young" },
  ]);
  assert.deepEqual(voiceChoices(null), []);
  assert.match(voiceSampleText("es"), /^Hola/);
  assert.match(voiceSampleText("pt-br"), /^Olá/);
  assert.match(voiceSampleText("ja"), /^Hi/);
});

test("the language is one of the choices", () => {
  const def = connectorById("elevenlabs-calls")!;
  const base = { apiKey: "sk_1", toNumber: "+573001234567" };
  assert.equal(validateConnectorValues(def, { ...base, language: "pt-br" }).ok, true);
  assert.equal(validateConnectorValues(def, { ...base, language: "klingon" }).ok, false);
  assert.equal(validateConnectorValues(def, base).ok, true);
});
