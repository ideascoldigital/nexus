import assert from "node:assert/strict";
import test from "node:test";

import {
  agentSignature,
  agentSpec,
  CALL_COOLDOWN_MS,
  callRequest,
  callVariables,
  eventOf,
  FOLLOW_UP_FIELD,
  followUpOf,
  followUpPrompt,
  pickPhoneNumber,
  readAgents,
  shouldAnnounce,
  baseLanguage,
  libraryChoices,
  voiceAccents,
  voiceChoices,
  voiceSampleText,
  botRules,
  parseBotRules,
  readBotRules,
  rulesFor,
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
  assert.match(es.conversation_config.agent.first_message, /^Hola, soy SEO, de Nexus\. \{\{nexus_opening_es\}\}$/);
  assert.match(es.conversation_config.agent.prompt.prompt, /Speak Spanish/);
  assert.equal(es.conversation_config.tts.model_id, "eleven_flash_v2_5");
  assert.equal(es.conversation_config.tts.voice_id, undefined);
  const en = agentSpec("Ads", { language: "en", voiceId: "v1" }) as typeof es;
  assert.match(en.conversation_config.agent.first_message, /^Hi, it's Ads from Nexus/);
  assert.equal(en.conversation_config.tts.voice_id, "v1");
  // Renamed bot or another voice: the agent is updated.
  assert.notEqual(agentSignature("SEO", {}), agentSignature("SEO 2", {}));
  assert.notEqual(agentSignature("SEO", {}), agentSignature("SEO", { voiceId: "v1" }));
  // It takes requests instead of sending the user to the chat, and writes them down after the call.
  assert.doesNotMatch(es.conversation_config.agent.prompt.prompt, /reply to you in the Nexus chat/);
  assert.match(es.conversation_config.agent.prompt.prompt, /never send them to the chat/);
  const field = (agentSpec("SEO", {}) as { platform_settings: { data_collection: Record<string, { type: string; description: string }> } })
    .platform_settings.data_collection[FOLLOW_UP_FIELD]!;
  assert.equal(field.type, "string");
  assert.match(field.description, /SEO/);
});

test("what the user asked for on a call becomes the bot's follow-up; nothing asked, nothing sent", () => {
  const asked = (value: unknown, status = "done") => ({
    status,
    transcript: [
      { role: "agent", message: "Hola, soy SEO." },
      { role: "user", message: "Perfecto,  ahora sube el PR\n y avísame" },
      { role: "user", message: "" },
    ],
    analysis: { data_collection_results: { [FOLLOW_UP_FIELD]: { value } } },
  });
  assert.deepEqual(followUpOf(asked("Sube el PR con los cambios y avisa al terminar.")), {
    request: "Sube el PR con los cambios y avisa al terminar.",
    said: ["Perfecto, ahora sube el PR y avísame"],
  });
  // Still being analysed, or nothing asked.
  assert.equal(followUpOf(asked("Sube el PR", "processing")), null);
  for (const nothing of ["", "  ", "none", "Nada.", null, undefined, 3]) assert.equal(followUpOf(asked(nothing)), null);
  assert.equal(followUpOf({ status: "done", analysis: null }), null);

  const es = followUpPrompt({ request: "Sube el PR", said: ["sube el PR"] });
  assert.match(es, /^📞 De la llamada/);
  assert.match(es, /\n\nSube el PR\n\nLo que te dije en la llamada:\n> sube el PR$/);
  assert.match(followUpPrompt({ request: "Ship it", said: [] }, "en"), /^📞 From our phone call just now — please do this:\n\nShip it$/);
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
  // A SIP trunk with its own dialing: prefix + country + number, no "+"; Twilio ignores it.
  assert.equal(callRequest({ phone_number_id: "p", provider: "sip_trunk" }, "a", "+57 300 123 4567", ctx, "https://x", "2528").body.to_number, "2528573001234567");
  assert.equal(callRequest({ phone_number_id: "p", provider: "twilio" }, "a", "+57 300 123 4567", ctx, "https://x", "2528").body.to_number, "+573001234567");
});

test("the agents map survives bad state", () => {
  assert.deepEqual(readAgents({}), {});
  assert.deepEqual(readAgents({ _agents: "nope" }), {});
  assert.deepEqual(readAgents({ _agents: '{"b1":{"agentId":"agent_1","sig":"s"}}' }), { b1: { agentId: "agent_1", sig: "s" } });
});

test("the account's voices: those that speak the language, else all; mine marked", () => {
  const raw = {
    voices: [
      { voice_id: "v2", name: "Sarah", category: "premade", labels: { gender: "female", accent: "american", age: "young" }, verified_languages: [{ language: "en" }] },
      { voice_id: "v1", name: "Ana", category: "cloned", labels: {}, verified_languages: [{ language: "es", accent: "colombian" }] },
      { name: "no id" },
    ],
  };
  assert.deepEqual(voiceChoices(raw, "es"), [{ id: "v1", name: "Ana", accent: "colombian", description: "colombian · yours" }]);
  // No voice verified for Japanese: all of them (the multilingual model speaks it with any).
  assert.deepEqual(voiceChoices(raw, "ja").map((v) => v.id), ["v1", "v2"]);
  assert.deepEqual(voiceChoices(null), []);
  assert.match(voiceSampleText("es"), /^Hola/);
  assert.match(voiceSampleText("pt-br"), /^Olá/);
  assert.match(voiceSampleText("ja"), /^Hi/);
});

test("the public library in the language: accent and sample in that language; accents most common first", () => {
  const raw = {
    voices: [
      { voice_id: "s1", public_owner_id: "o1", name: " Camila ", gender: "female", accent: "latin american", preview_url: "https://x/en.mp3", verified_languages: [{ language: "es", accent: "Colombian", preview_url: "https://x/co.mp3" }] },
      { voice_id: "s2", public_owner_id: "o2", name: "Andrés", gender: "male", age: "middle_aged", verified_languages: [{ language: "es", accent: "colombian" }], preview_url: "https://x/2.mp3" },
      { voice_id: "s3", public_owner_id: "o3", name: "Lupita", accent: "mexican" },
      { voice_id: "s4", name: "no owner" },
    ],
  };
  const lib = libraryChoices(raw, "es");
  assert.deepEqual(lib[0], { id: "s1", name: "Camila", ownerId: "o1", accent: "colombian", previewUrl: "https://x/co.mp3", description: "library · female · colombian" });
  assert.equal(lib[1]!.previewUrl, "https://x/2.mp3");
  assert.equal(lib.length, 3);
  assert.deepEqual(voiceAccents(lib), ["colombian", "mexican"]);
  assert.equal(baseLanguage("pt-br"), "pt");
});

test("the language is one of the choices", () => {
  const def = connectorById("elevenlabs-calls")!;
  const base = { apiKey: "sk_1", toNumber: "+573001234567" };
  assert.equal(validateConnectorValues(def, { ...base, language: "pt-br" }).ok, true);
  assert.equal(validateConnectorValues(def, { ...base, language: "klingon" }).ok, false);
  assert.equal(validateConnectorValues(def, base).ok, true);
});

test("a bot's own rules: the general ones, its own on top, or none", () => {
  const general = { onFinished: "true", onFailed: "true", minMinutes: "2" };
  const values = {
    ...general,
    _botRules: JSON.stringify({
      quiet: { auto: "off" },
      own: { auto: "custom", onFinished: false, minMinutes: 0 },
      junk: { auto: "sometimes" },
    }),
  };
  assert.equal(rulesFor(values, "anyone"), values);
  assert.equal(rulesFor(values, "quiet"), null);
  const own = rulesFor(values, "own")!;
  assert.equal(own.onFinished, "false");
  assert.equal(own.onFailed, "true");
  assert.equal(own.minMinutes, "0");
  assert.deepEqual(botRules(values, "junk"), { auto: "default" });
  assert.deepEqual(Object.keys(readBotRules(values)).sort(), ["own", "quiet"]);
  assert.deepEqual(readBotRules({ _botRules: "not json" }), {});
  assert.equal(parseBotRules({ auto: "custom", minMinutes: -1 })?.minMinutes, undefined);
  assert.deepEqual(parseBotRules({ auto: "custom", onFailed: true, minMinutes: 5.7 }), { auto: "custom", onFailed: true, minMinutes: 5 });
});

test("a call the bot chose opens with its own message", () => {
  const ctx = { botName: "Ops", event: "message" as const, summary: "El deploy de producción terminó bien." };
  const v = callVariables(ctx);
  assert.equal(v.nexus_opening_es, "El deploy de producción terminó bien.");
  assert.equal(callVariables({ ...ctx, event: "failed" }).nexus_opening_es, "tuvo un problema: El deploy de producción terminó bien.");
});
