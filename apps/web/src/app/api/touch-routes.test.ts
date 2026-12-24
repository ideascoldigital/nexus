import assert from "node:assert/strict";
import fs from "node:fs";
import { after, beforeEach, test } from "node:test";

// Env setup must stay above every other import — the route modules reach
// @nexux/db, whose client is built (and migrated) at module load.
import { testDbDir } from "./routes.test-setup";
import { prisma } from "@nexux/db";
import type { NextRequest } from "next/server";

import { POST as actOnTouch } from "./bots/[botId]/runs/[runId]/touch/route";
import { parseTouchState } from "@/lib/bot-touch";

after(async () => {
  await prisma.$disconnect();
  fs.rmSync(testDbDir, { recursive: true, force: true });
});

const touch = "```touch\n" + JSON.stringify({ channel: "whatsapp-web", to: "+573000000000", text: "Hola" }) + "\n```";

let botId = "";
let sessionId = "";
let runId = "";

beforeEach(async () => {
  await prisma.botRun.deleteMany({});
  await prisma.botSession.deleteMany({});
  await prisma.bot.deleteMany({});
  const bot = await prisma.bot.create({ data: { name: "Enviador" } });
  botId = bot.id;
  const session = await prisma.botSession.create({ data: { botId, containerName: "c1", status: "ready" } });
  sessionId = session.id;
  const run = await prisma.botRun.create({
    data: { botId, sessionId, prompt: "prepara el toque", status: "completed", result: `Va uno.\n\n${touch}` },
  });
  runId = run.id;
});

const discard = () =>
  actOnTouch(
    new Request("http://localhost/t", { method: "POST", body: JSON.stringify({ index: 0, action: "discard" }) }) as NextRequest,
    { params: Promise.resolve({ botId, runId }) },
  );

async function handedTo(status: string) {
  const send = await prisma.botRun.create({ data: { botId, sessionId, prompt: "envía", status } });
  await prisma.botRun.update({
    where: { id: runId },
    data: { touchState: JSON.stringify({ 0: { status: "sent", runId: send.id } }) },
  });
}

const stateNow = async () => parseTouchState((await prisma.botRun.findUniqueOrThrow({ where: { id: runId } })).touchState);

test("a touch whose send was stopped can be discarded", async () => {
  await handedTo("canceled");
  assert.equal((await discard()).status, 200);
  assert.deepEqual(await stateNow(), { 0: { status: "discarded" } });
});

test("a touch that went out cannot be discarded", async () => {
  await handedTo("completed");
  assert.equal((await discard()).status, 409);
  assert.equal((await stateNow())[0]?.status, "sent");
});
