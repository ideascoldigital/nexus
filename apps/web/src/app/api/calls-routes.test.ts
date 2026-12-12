import assert from "node:assert/strict";
import fs from "node:fs";
import { after, beforeEach, test } from "node:test";

// Env setup must stay above every other import (throwaway DB → ephemeral vault key).
import { testDbDir } from "./routes.test-setup";
import { NextRequest } from "next/server";
import { prisma } from "@nexux/db";

import { PUT as put } from "./connectors/[id]/route";
import { POST as testCallRoute } from "./connectors/[id]/test-call/route";
import { callForRun, resetCallCooldown } from "@/services/run-calls";

// A fake ElevenLabs: records each call it was asked to place.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- request bodies, read loosely
const placed: { url: string; key: string | null; body: Record<string, any> }[] = [];
let refuse = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!url.startsWith("https://api.elevenlabs.io/")) return realFetch(input, init);
  placed.push({ url, key: new Headers(init?.headers).get("xi-api-key"), body: JSON.parse(String(init?.body)) });
  if (refuse) return new Response(JSON.stringify({ detail: [{ msg: "agent_phone_number_id not found" }] }), { status: 422 });
  return new Response(JSON.stringify({ success: true, message: "ok", conversation_id: "conv_1", callSid: "CA1" }), { status: 200 });
}) as typeof fetch;

after(async () => {
  globalThis.fetch = realFetch;
  await prisma.$disconnect();
  fs.rmSync(testDbDir, { recursive: true, force: true });
});

beforeEach(async () => {
  placed.length = 0;
  refuse = false;
  resetCallCooldown();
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

const phone = { apiKey: "sk_test", agentId: "agent_1", phoneNumberId: "phnum_1", toNumber: "+57 300 123 4567" };

async function finishedRun(opts: { name?: string; minutes: number; status?: string; needsInput?: boolean; result?: string }) {
  const bot = await prisma.bot.create({ data: { name: opts.name ?? "SEO" } });
  const session = await prisma.botSession.create({ data: { botId: bot.id, containerName: `c-${bot.id}` } });
  const startedAt = new Date(Date.now() - opts.minutes * 60_000);
  const run = await prisma.botRun.create({
    data: {
      botId: bot.id,
      sessionId: session.id,
      prompt: "audita el sitio",
      status: opts.status ?? "completed",
      needsInput: opts.needsInput ?? false,
      result: opts.result ?? "Listo: **AUDIT.md** con 12 hallazgos.",
      startedAt,
      finishedAt: new Date(),
    },
  });
  return { bot, run };
}

test("settings: saved like an app; the chosen channel must be complete", async () => {
  const bad = await put(req("/c", "PUT", { values: { apiKey: "sk_test", agentId: "agent_1" } }), params("elevenlabs-calls"));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /phone number ID/);
  const ok = await put(req("/c", "PUT", { values: phone }), params("elevenlabs-calls"));
  assert.equal(ok.status, 200, await ok.clone().text());
  const row = await prisma.connector.findUnique({ where: { id: "elevenlabs-calls" } });
  assert.ok(row);
});

test("a long task calls the user with what happened; a quick one, or one right after a call, doesn't", async () => {
  await put(req("/c", "PUT", { values: phone }), params("elevenlabs-calls"));
  const quick = await finishedRun({ minutes: 0.5 });
  assert.equal(await callForRun(quick.run.id), null);
  assert.equal(placed.length, 0);

  const long = await finishedRun({ minutes: 5 });
  assert.deepEqual(await callForRun(long.run.id), { ok: true, conversationId: "conv_1" });
  assert.equal(placed.length, 1);
  assert.equal(placed[0]!.url, "https://api.elevenlabs.io/v1/convai/twilio/outbound-call");
  assert.equal(placed[0]!.key, "sk_test");
  assert.equal(placed[0]!.body.to_number, "+573001234567");
  const vars = placed[0]!.body.conversation_initiation_client_data.dynamic_variables;
  assert.equal(vars.nexus_bot, "SEO");
  assert.equal(vars.nexus_event_es, "terminó su tarea");
  assert.equal(vars.nexus_summary, "Listo: AUDIT.md con 12 hallazgos.");

  // Another long one a moment later: the cooldown holds it.
  const next = await finishedRun({ name: "Ads", minutes: 5 });
  assert.equal(await callForRun(next.run.id), null);
  assert.equal(placed.length, 1);
});

test("only the bots chosen call, and a refused call is reported, not thrown", async () => {
  const chosen = await prisma.bot.create({ data: { name: "Chosen" } });
  await put(req("/c", "PUT", { values: phone, botIds: [chosen.id] }), params("elevenlabs-calls"));
  const other = await finishedRun({ name: "Other", minutes: 5 });
  assert.equal(await callForRun(other.run.id), null);

  const session = await prisma.botSession.create({ data: { botId: chosen.id, containerName: "c-chosen" } });
  const failed = await prisma.botRun.create({
    data: { botId: chosen.id, sessionId: session.id, prompt: "x", status: "error", error: "The browser crashed", startedAt: new Date(Date.now() - 600_000), finishedAt: new Date() },
  });
  refuse = true;
  const out = await callForRun(failed.id);
  assert.deepEqual(out, { ok: false, error: "ElevenLabs: agent_phone_number_id not found" });
  assert.equal(placed.at(-1)!.body.conversation_initiation_client_data.dynamic_variables.nexus_event, "ran into a problem");
});

test("no settings, no call; the test button calls now, from Nexus's own page only", async () => {
  const { run } = await finishedRun({ minutes: 5 });
  assert.equal(await callForRun(run.id), null);
  assert.equal((await testCallRoute(req("/t", "POST", {}), params("elevenlabs-calls"))).status, 502);
  await put(req("/c", "PUT", { values: phone }), params("elevenlabs-calls"));
  const foreign = new NextRequest("http://localhost:3100/t", { method: "POST", body: "{}", headers: { "content-type": "text/plain", host: "localhost:3100" } });
  assert.equal((await testCallRoute(foreign, params("elevenlabs-calls"))).status, 403);
  assert.equal((await testCallRoute(req("/t", "POST", {}), params("gmail"))).status, 404);
  const ok = await testCallRoute(req("/t", "POST", {}), params("elevenlabs-calls"));
  assert.equal(ok.status, 200);
  assert.match(placed.at(-1)!.body.conversation_initiation_client_data.dynamic_variables.nexus_summary, /prueba/);
});
