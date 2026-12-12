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
import { callForRun, resetCallCooldown } from "@/services/run-calls";
import { messageForRun, resetMessageCooldown } from "@/services/whatsapp-notify";

// Fake ElevenLabs and Simplifybot: record what Nexus asked and answer like them.
type Seen = { method: string; url: string; key: string | null; body: Record<string, unknown> | null };
const seen: Seen[] = [];
let phones: unknown[] = [{ phone_number_id: "phnum_1", phone_number: "+15550100", provider: "twilio" }];
let agentCount = 0;
let callFails = false;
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
