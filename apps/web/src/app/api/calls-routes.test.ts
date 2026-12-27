import assert from "node:assert/strict";
import fs from "node:fs";
import { after, beforeEach, test } from "node:test";

// Env setup must stay above every other import (throwaway DB → ephemeral vault key).
import { testDbDir } from "./routes.test-setup";
import { NextRequest } from "next/server";
import { prisma } from "@nexux/db";

import { DELETE as disconnect, PATCH as patch, PUT as put } from "./connectors/[id]/route";
import { POST as testRoute } from "./connectors/[id]/test/route";
import { POST as voicesRoute } from "./connectors/[id]/voices/route";
import { POST as sampleRoute } from "./connectors/[id]/voices/sample/route";
import { callForRun, followUpAfterCall, resetCallCooldown } from "@/services/run-calls";
import { POST as botCallRoute } from "./bots/[botId]/call/route";
import { GET as getRules, PUT as putRules } from "./bots/[botId]/call-rules/route";
import { grantVault, revokeVault } from "@/lib/bot-vault-access";
import { messageForRun, resetMessageCooldown } from "@/services/whatsapp-notify";

// Fake ElevenLabs and Simplifybot: record what Nexus asked and answer like them.
type Seen = { method: string; url: string; key: string | null; body: Record<string, unknown> | null };
const seen: Seen[] = [];
let phones: unknown[] = [{ phone_number_id: "phnum_1", phone_number: "+15550100", provider: "twilio" }];
let agentCount = 0;
let callFails = false;
let conversation: Record<string, unknown> = { status: "done", analysis: null };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const h = new Headers(init?.headers);
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  if (url.startsWith("https://api.elevenlabs.io/")) {
    seen.push({ method: init?.method ?? "GET", url, key: h.get("xi-api-key"), body });
    if (url.endsWith("/v1/convai/phone-numbers")) return json(200, phones);
    if (url.endsWith("/v1/voices")) {
      return h.get("xi-api-key") === "sk_bad"
        ? json(401, { detail: { message: "Invalid API key" } })
        : json(200, { voices: [{ voice_id: "v1", name: "Ana", labels: { gender: "female" }, verified_languages: [{ language: "es" }] }] });
    }
    if (url.includes("/v1/shared-voices?")) {
      return json(200, {
        voices: [
          { voice_id: "v1", public_owner_id: "o0", name: "Ana" },
          { voice_id: "s1", public_owner_id: "o1", name: "Camila", verified_languages: [{ language: "es", accent: "colombian", preview_url: "https://x/co.mp3" }] },
        ],
      });
    }
    if (url.includes("/v1/voices/add/")) return json(200, { voice_id: "added_1" });
    if (url.includes("/v1/text-to-speech/")) return new Response(new Uint8Array([0x49, 0x44, 0x33]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    if (url.endsWith("/v1/convai/agents/create")) return json(200, { agent_id: `agent_${++agentCount}` });
    if (url.includes("/v1/convai/agents/")) return json(200, {});
    if (url.includes("/v1/convai/conversations/")) return json(200, conversation);
    if (url.endsWith("/outbound-call")) {
      return callFails ? json(422, { detail: [{ msg: "to_number is not valid" }] }) : json(200, { success: true, conversation_id: "conv_1" });
    }
  }
  if (url.startsWith("https://api.simplifybot.co/")) {
    seen.push({ method: init?.method ?? "GET", url, key: h.get("x-api-key"), body });
    if (url.includes("/public/whatsapp-templates")) {
      return json(200, { data: [{ name: "nexus_aviso", language: "es", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "{{1}} {{2}}: {{3}}" }] }] });
    }
    if (url.endsWith("/public/messages/template")) return json(200, { messageId: "wamid.1", status: "sent" });
  }
  return realFetch(input, init);
}) as typeof fetch;

after(async () => {
  globalThis.fetch = realFetch;
  await prisma.$disconnect();
  fs.rmSync(testDbDir, { recursive: true, force: true });
});

beforeEach(async () => {
  seen.length = 0;
  phones = [{ phone_number_id: "phnum_1", phone_number: "+15550100", provider: "twilio" }];
  callFails = false;
  conversation = { status: "done", analysis: null };
  resetCallCooldown();
  resetMessageCooldown();
  await prisma.connector.deleteMany({});
  await prisma.bot.deleteMany({});
});

const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost:3100${url}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", host: "localhost:3100" },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const calls = { apiKey: "sk_test", toNumber: "+57 300 123 4567" };
const agents = async () => {
  const row = await prisma.connector.findUnique({ where: { id: "elevenlabs-calls" } });
  return JSON.parse(((row?.config ?? {}) as Record<string, string>)._agents ?? "{}") as Record<string, { agentId: string }>;
};

async function finishedRun(bot: { id: string }, opts: { minutes: number; status?: string; result?: string } = { minutes: 5 }) {
  const session = await prisma.botSession.create({ data: { botId: bot.id, containerName: `c-${bot.id}-${Math.random()}` } });
  return prisma.botRun.create({
    data: {
      botId: bot.id,
      sessionId: session.id,
      prompt: "audita el sitio",
      status: opts.status ?? "completed",
      result: opts.result ?? "Listo: **AUDIT.md** con 12 hallazgos.",
      error: opts.status === "error" ? "The browser crashed" : null,
      startedAt: new Date(Date.now() - opts.minutes * 60_000),
      finishedAt: new Date(),
    },
  });
}

test("saving makes a voice agent for each chosen bot and finds the number; choosing fewer removes theirs", async () => {
  const seo = await prisma.bot.create({ data: { name: "SEO" } });
  const ads = await prisma.bot.create({ data: { name: "Ads" } });
  const res = await put(req("/c", "PUT", { values: calls, botIds: [seo.id, ads.id] }), params("elevenlabs-calls"));
  assert.deepEqual(await res.json(), { ok: true, calls: { made: 2, removed: 0, from: "+15550100" } });
  const made = seen.filter((s) => s.url.endsWith("/agents/create"));
  assert.deepEqual(made.map((m) => m.body!.name).sort(), ["Nexus · Ads", "Nexus · SEO"]);
  assert.ok(made.every((m) => m.key === "sk_test"));
  assert.deepEqual(Object.keys(await agents()).sort(), [seo.id, ads.id].sort());

  // Saving again (a new voice) updates them instead of making new ones; the map survives the edit.
  seen.length = 0;
  await put(req("/c", "PUT", { values: { ...calls, apiKey: "", voiceId: "v2" } }), params("elevenlabs-calls"));
  assert.equal(seen.filter((s) => s.url.endsWith("/agents/create")).length, 0);
  assert.equal(seen.filter((s) => s.method === "PATCH").length, 2);

  seen.length = 0;
  const fewer = await patch(req("/c", "PATCH", { botIds: [seo.id] }), params("elevenlabs-calls"));
  assert.deepEqual((await fewer.json()).calls, { made: 0, removed: 1, from: "+15550100" });
  assert.equal(seen.filter((s) => s.method === "DELETE").length, 1);
  assert.deepEqual(Object.keys(await agents()), [seo.id]);

  seen.length = 0;
  await disconnect(req("/c", "DELETE"), params("elevenlabs-calls"));
  assert.equal(seen.filter((s) => s.method === "DELETE").length, 1);
});

test("no number in ElevenLabs: saved, with a warning that says what to do", async () => {
  phones = [];
  const res = await put(req("/c", "PUT", { values: calls }), params("elevenlabs-calls"));
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.match(body.warning, /Import one/);
});

test("a long task calls with that bot's agent; a quick one, or one right after a call, doesn't", async () => {
  await put(req("/c", "PUT", { values: calls }), params("elevenlabs-calls"));
  const seo = await prisma.bot.create({ data: { name: "SEO" } });
  assert.equal(await callForRun((await finishedRun(seo, { minutes: 0.5 })).id), null);

  const out = await callForRun((await finishedRun(seo)).id);
  assert.deepEqual(out, { ok: true, conversationId: "conv_1" });
  // All bots chosen: the agent is made on its first call.
  assert.ok((await agents())[seo.id]);
  const call = seen.find((s) => s.url.endsWith("/twilio/outbound-call"))!;
  assert.equal(call.body!.agent_id, (await agents())[seo.id]!.agentId);
  assert.equal(call.body!.agent_phone_number_id, "phnum_1");
  assert.equal(call.body!.to_number, "+573001234567");
  const vars = (call.body!.conversation_initiation_client_data as { dynamic_variables: Record<string, string> }).dynamic_variables;
  assert.equal(vars.nexus_summary, "Listo: AUDIT.md con 12 hallazgos.");

  assert.equal(await callForRun((await finishedRun(seo)).id), null);
});

test("a refused call is reported, not thrown; the test button calls from Nexus's own page only", async () => {
  await put(req("/c", "PUT", { values: calls }), params("elevenlabs-calls"));
  const seo = await prisma.bot.create({ data: { name: "SEO" } });
  callFails = true;
  assert.deepEqual(await callForRun((await finishedRun(seo, { minutes: 5, status: "error" })).id), { ok: false, error: "ElevenLabs: to_number is not valid" });
  callFails = false;
  const foreign = new NextRequest("http://localhost:3100/t", { method: "POST", body: "{}", headers: { "content-type": "text/plain", host: "localhost:3100" } });
  assert.equal((await testRoute(foreign, params("elevenlabs-calls"))).status, 403);
  assert.equal((await testRoute(req("/t", "POST", {}), params("gmail"))).status, 404);
  assert.equal((await testRoute(req("/t", "POST", {}), params("elevenlabs-calls"))).status, 200);
});

test("WhatsApp messages the user on a long task, in the approved template that fits", async () => {
  const seo = await prisma.bot.create({ data: { name: "SEO" } });
  await put(req("/c", "PUT", { values: { token: "sbk_test" } }), params("whatsapp"));
  // No number to message: nothing.
  assert.equal(await messageForRun((await finishedRun(seo)).id), null);
  assert.equal((await testRoute(req("/t", "POST", {}), params("whatsapp"))).status, 502);

  await put(req("/c", "PUT", { values: { token: "", notifyTo: "+57 300 123 4567" } }), params("whatsapp"));
  const out = await messageForRun((await finishedRun(seo)).id);
  assert.deepEqual(out, { ok: true, template: "nexus_aviso", text: "SEO terminó su tarea: Listo: AUDIT.md con 12 hallazgos." });
  const sent = seen.find((s) => s.url.endsWith("/public/messages/template"))!;
  assert.equal(sent.key, "sbk_test");
  assert.deepEqual(sent.body, {
    phone: "+573001234567",
    template: { name: "nexus_aviso", language: "es", parameters: ["SEO", "terminó su tarea", "Listo: AUDIT.md con 12 hallazgos."] },
  });
  // Quick ones and bursts don't message.
  assert.equal(await messageForRun((await finishedRun(seo, { minutes: 0.2 })).id), null);
  assert.equal(await messageForRun((await finishedRun(seo)).id), null);
  assert.equal((await testRoute(req("/t", "POST", {}), params("whatsapp"))).status, 200);
});

test("the voice picker reads the account's voices with the key just typed, and plays a line in the language", async () => {
  const listed = await voicesRoute(req("/v", "POST", { apiKey: "sk_new", language: "es" }), params("elevenlabs-calls"));
  const body = await listed.json();
  assert.deepEqual(body.mine, [{ id: "v1", name: "Ana", description: "female" }]);
  // The library in Spanish, without the voices already in the account.
  assert.deepEqual(body.library.map((v: { id: string; accent?: string }) => [v.id, v.accent]), [["s1", "colombian"]]);
  assert.match(seen.find((s) => s.url.includes("/shared-voices?"))!.url, /language=es&page_size=100/);
  assert.equal(seen.at(-1)!.key, "sk_new");
  // Picking it adds it to the account.
  const added = await voicesRoute(req("/v", "POST", { apiKey: "sk_new", add: { ownerId: "o1", voiceId: "s1", name: "Camila" } }), params("elevenlabs-calls"));
  assert.deepEqual(await added.json(), { voiceId: "added_1" });
  const add = seen.find((s) => s.url.includes("/voices/add/"))!;
  assert.match(add.url, /\/v1\/voices\/add\/o1\/s1$/);
  assert.deepEqual(add.body, { new_name: "Camila" });
  assert.equal((await voicesRoute(req("/v", "POST", { language: "klingon" }), params("elevenlabs-calls"))).status, 400);
  const bad = await voicesRoute(req("/v", "POST", { apiKey: "sk_bad" }), params("elevenlabs-calls"));
  assert.equal(bad.status, 502);
  assert.match((await bad.json()).error, /Invalid API key/);
  // Nothing typed, nothing saved: say so.
  assert.match((await (await voicesRoute(req("/v", "POST", {}), params("elevenlabs-calls"))).json()).error, /Paste your ElevenLabs API key/);

  await put(req("/c", "PUT", { values: calls }), params("elevenlabs-calls"));
  const audio = await sampleRoute(req("/s", "POST", { voiceId: "v1", language: "es" }), params("elevenlabs-calls"));
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get("content-type"), "audio/mpeg");
  assert.equal((await audio.arrayBuffer()).byteLength, 3);
  const tts = seen.find((s) => s.url.includes("/text-to-speech/v1"))!;
  assert.equal(tts.key, "sk_test");
  assert.equal(tts.body!.language_code, "es");
  assert.match(String(tts.body!.text), /^Hola/);
  assert.equal((await sampleRoute(req("/s", "POST", { voiceId: "../x", language: "es" }), params("elevenlabs-calls"))).status, 400);
  assert.equal((await sampleRoute(req("/s", "POST", { voiceId: "v1", language: "xx" }), params("elevenlabs-calls"))).status, 400);
});

const botParams = (botId: string) => ({ params: Promise.resolve({ botId }) });

test("a bot calls when it decides, with its own message, only during its task and once a minute; its task then doesn't call again", async () => {
  const ops = await prisma.bot.create({ data: { name: "Ops" } });
  const token = grantVault({ botId: ops.id, runId: "r1", container: "c1", dockerHost: null });
  const ask = (t: string | null, message: string) =>
    new NextRequest("http://localhost:3100/call", {
      method: "POST",
      body: JSON.stringify({ message }),
      headers: { "content-type": "application/json", ...(t ? { "x-nexux-vault-token": t } : {}) },
    });
  // Not set up yet: it says where the user sets calls up.
  const early = await botCallRoute(ask(token, "El deploy terminó."), botParams(ops.id));
  assert.equal(early.status, 400);
  assert.match((await early.json()).error, /Settings → Channels → Calls/);

  await put(req("/c", "PUT", { values: calls }), params("elevenlabs-calls"));
  const run = await finishedRun(ops);
  assert.equal((await botCallRoute(ask(null, "hola"), botParams(ops.id))).status, 401);
  const ok = await botCallRoute(ask(token, "El deploy de producción terminó bien."), botParams(ops.id));
  assert.equal(ok.status, 200);
  const call = seen.find((s) => s.url.endsWith("/outbound-call"))!;
  const vars = (call.body!.conversation_initiation_client_data as { dynamic_variables: Record<string, string> }).dynamic_variables;
  assert.equal(vars.nexus_opening_es, "El deploy de producción terminó bien.");
  assert.equal((await botCallRoute(ask(token, "otra vez"), botParams(ops.id))).status, 400);
  // It already called about this task: the automatic call is skipped.
  resetCallCooldown({ keepBotCalls: true });
  assert.equal(await callForRun(run.id), null);

  // Another bot's token cannot call as Ops.
  const other = await prisma.bot.create({ data: { name: "SEO" } });
  const otherToken = grantVault({ botId: other.id, runId: "r2", container: "c2", dockerHost: null });
  assert.equal((await botCallRoute(ask(otherToken, "hola"), botParams(ops.id))).status, 401);
  revokeVault(token);
  revokeVault(otherToken);
});

test("a bot's own rules: off means only its own calls, custom overrides the general ones", async () => {
  await put(req("/c", "PUT", { values: calls }), params("elevenlabs-calls"));
  const seo = await prisma.bot.create({ data: { name: "SEO" } });
  const rules = (body: unknown) =>
    new NextRequest("http://localhost:3100/r", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json", host: "localhost:3100" } });

  const first = await (await getRules(req("/r", "GET"), botParams(seo.id))).json();
  assert.deepEqual({ connected: first.connected, allowed: first.allowed, rules: first.rules }, { connected: true, allowed: true, rules: { auto: "default" } });

  assert.equal((await putRules(rules({ auto: "off" }), botParams(seo.id))).status, 200);
  assert.equal(await callForRun((await finishedRun(seo)).id), null);

  // Custom: every task, however quick, but not when it fails.
  await putRules(rules({ auto: "custom", minMinutes: 0, onFailed: false }), botParams(seo.id));
  assert.deepEqual(await callForRun((await finishedRun(seo, { minutes: 0.1 })).id), { ok: true, conversationId: "conv_1" });
  resetCallCooldown();
  assert.equal(await callForRun((await finishedRun(seo, { minutes: 5, status: "error" })).id), null);

  // Back to the general rules; the API key the save kept is untouched.
  await putRules(rules({ auto: "default" }), botParams(seo.id));
  resetCallCooldown();
  assert.equal(await callForRun((await finishedRun(seo, { minutes: 0.1 })).id), null);
  assert.equal((await putRules(rules({ auto: "sometimes" }), botParams(seo.id))).status, 400);
  const foreign = new NextRequest("http://localhost:3100/r", { method: "PUT", body: "{}", headers: { "content-type": "text/plain", host: "localhost:3100" } });
  assert.equal((await putRules(foreign, botParams(seo.id))).status, 403);
});

test("what the user asks on the call goes to the conversation the call came from, once the call is analysed", async () => {
  await put(req("/c", "PUT", { values: calls }), params("elevenlabs-calls"));
  const seo = await prisma.bot.create({ data: { name: "SEO" } });
  const chat = await prisma.botConversation.create({ data: { botId: seo.id } });
  const run = await finishedRun(seo);
  await prisma.botRun.update({ where: { id: run.id }, data: { conversationId: chat.id } });

  // In progress first, then done with the analysis.
  conversation = { status: "in-progress" };
  let polls = 0;
  const sent = new Promise<{ botId: string; prompt: string; opts: { hold?: boolean; conversationId?: string | null } }>((resolve) => {
    void callForRun(run.id, {
      followUp: {
        pollMs: 1,
        enqueue: async (botId, prompt, opts) => resolve({ botId, prompt, opts }),
      },
    });
  });
  const ready = setInterval(() => {
    if (seen.some((s) => s.url.includes("/conversations/conv_1")) && ++polls > 1) {
      conversation = {
        status: "done",
        transcript: [{ role: "user", message: "Sí, ahora publica el reporte" }],
        analysis: { data_collection_results: { nexus_follow_up: { value: "Publica el reporte de la auditoría." } } },
      };
      clearInterval(ready);
    }
  }, 1);
  const got = await sent;
  assert.equal(got.botId, seo.id);
  assert.deepEqual(got.opts, { hold: true, conversationId: chat.id });
  assert.match(got.prompt, /Publica el reporte de la auditoría\./);
  assert.match(got.prompt, /> Sí, ahora publica el reporte/);
  assert.ok(seen.every((s) => !s.url.includes("/conversations/") || s.key === "sk_test"));

  // A call where the user asked for nothing sends nothing.
  conversation = { status: "done", analysis: { data_collection_results: { nexus_follow_up: { value: "" } } } };
  let enqueued = 0;
  const none = await followUpAfterCall({ apiKey: "sk_test" }, "conv_2", { botId: seo.id, conversationId: null }, {
    pollMs: 1,
    enqueue: async () => void enqueued++,
  });
  assert.equal(none, null);
  assert.equal(enqueued, 0);
});
