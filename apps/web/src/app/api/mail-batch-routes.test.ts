import assert from "node:assert/strict";
import fs from "node:fs";
import { after, beforeEach, test } from "node:test";

// Env setup must stay above every other import — the route modules reach
// @nexux/db, whose client is built (and migrated) at module load.
import { testDbDir } from "./routes.test-setup";
import { prisma } from "@nexux/db";
import type { NextRequest } from "next/server";

import { POST as actOnMail } from "./bots/[botId]/runs/[runId]/mail/route";
import { dueScheduled, parseMailState, stillScheduled } from "@/lib/bot-mail";
import { PACE_MAX_MS } from "@/lib/bot-pace";

after(async () => {
  await prisma.$disconnect();
  fs.rmSync(testDbDir, { recursive: true, force: true });
});

const def = {
  name: "Ventas",
  tagline: "",
  needs: { channels: ["messaging"], apps: [], optional: [] },
  bots: [],
  channels: [{ id: "messaging", approval: "per_message", limits: { hours: "08:00-12:00" } }],
  sources: [],
  first_tasks: [],
};

const mail = (to: string, subject: string) =>
  "```mail\n" + JSON.stringify({ to, subject, body: `Buenos días. ${subject}` }) + "\n```";

let botId = "";
let runId = "";

beforeEach(async () => {
  await prisma.botRun.deleteMany({});
  await prisma.botSession.deleteMany({});
  await prisma.bot.deleteMany({});
  await prisma.botTeam.deleteMany({});
  const team = await prisma.botTeam.create({
    data: { name: "Ventas", tagline: "", slug: "ventas", channelId: "gmail", def: def as unknown as object },
  });
  const bot = await prisma.bot.create({ data: { name: "Mateo", teamId: team.id } });
  botId = bot.id;
  const session = await prisma.botSession.create({ data: { botId, containerName: "c1", status: "ready" } });
  const run = await prisma.botRun.create({
    data: {
      botId,
      sessionId: session.id,
      prompt: "prepara los correos",
      status: "completed",
      result: ["Van tres.", mail("a@colegio.edu", "Uno"), mail("b@colegio.edu", "Dos"), mail("c@colegio.edu", "Tres")].join("\n\n"),
    },
  });
  runId = run.id;
});

const post = (body: unknown, ids = { botId, runId }) =>
  actOnMail(new Request("http://localhost/m", { method: "POST", body: JSON.stringify(body) }) as NextRequest, {
    params: Promise.resolve(ids),
  });

const itemsOf = (...idx: number[]) =>
  idx.map((i) => ({ index: i, mail: { to: `${"abc"[i]}@colegio.edu`, subject: ["Uno", "Dos", "Tres"][i]!, body: "Hola" } }));

const stateNow = async () => parseMailState((await prisma.botRun.findUniqueOrThrow({ where: { id: runId } })).mailState);

test("one approval covers the batch, and nothing leaves in that call", async () => {
  const res = await post({ action: "send", items: itemsOf(0, 1, 2) });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.count, 3);

  const state = await stateNow();
  // Scheduled, not sent: approving is a yes, not a send.
  assert.deepEqual(
    [0, 1, 2].map((i) => state[i]?.status),
    ["scheduled", "scheduled", "scheduled"],
  );
  assert.equal(stillScheduled(state).count, 3);
});

test("the pace comes from the team's own window, and they are spaced by it", async (t) => {
  // At the window's opening: run near its end, the second email no longer
  // fits today and waits for tomorrow, which is another rule than this one.
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 0, 14, 8, 0, 0) });
  await post({ action: "send", items: itemsOf(0, 1, 2) });
  const state = await stateNow();
  const ats = [0, 1, 2].map((i) => Date.parse((state[i] as { at: string }).at));
  // 08:00-12:00 over three emails is 80 minutes, capped at the maximum pace.
  assert.equal(ats[1]! - ats[0]!, PACE_MAX_MS);
  assert.equal(ats[2]! - ats[1]!, PACE_MAX_MS);
});

test("preview answers the plan and writes nothing, so the warning carries real numbers", async () => {
  const res = await post({ action: "send", items: itemsOf(0, 1, 2), preview: true });
  const body = await res.json();
  assert.equal(body.preview, true);
  assert.equal(body.count, 3);
  assert.equal(body.everyMs, PACE_MAX_MS);
  assert.equal(body.hours, "08:00-12:00", "the window is named in the warning");
  assert.deepEqual(await stateNow(), {}, "a preview leaves the reply untouched");
});

test("the gate refuses what it cannot vouch for", async () => {
  assert.equal((await post({ action: "send", items: itemsOf(0, 1).concat([{ index: 9, mail: itemsOf(0)[0]!.mail }]) })).status, 404);
  assert.equal((await post({ action: "send", items: itemsOf(0, 0) })).status, 400, "the same email twice");
  assert.equal(
    (await post({ action: "send", items: [{ index: 0, mail: { to: "nope", subject: "x", body: "y" } }, ...itemsOf(1)] })).status,
    400,
    "one bad address refuses the whole batch",
  );
  assert.equal((await post({ action: "send", items: itemsOf(0) })).status, 400, "one alone is the card's own Send");
  assert.deepEqual(await stateNow(), {}, "a refused batch schedules none of it");
});

test("a batch cannot cover an email that was already handled", async () => {
  assert.equal((await post({ index: 0, action: "discard" })).status, 200);
  const res = await post({ action: "send", items: itemsOf(0, 1) });
  assert.equal(res.status, 409);
  const state = await stateNow();
  assert.equal(state[1], undefined, "and it schedules nothing else either");
});

test("approving twice schedules once", async () => {
  assert.equal((await post({ action: "send", items: itemsOf(0, 1, 2) })).status, 200);
  assert.equal((await post({ action: "send", items: itemsOf(0, 1, 2) })).status, 409);
});

test("a real day's worth goes in one approval: fifty is not a special case", async () => {
  // Their quota is sixty leads a day, so a batch cap of fifty would 400 on an
  // ordinary Tuesday. What caps a day is the quota, not a number chosen here.
  const many = Array.from({ length: 60 }, (_, i) => mail(`c${i}@colegio.edu`, `Asunto ${i}`));
  const run = await prisma.botRun.findUniqueOrThrow({ where: { id: runId }, select: { sessionId: true, botId: true } });
  const big = await prisma.botRun.create({
    data: { botId: run.botId, sessionId: run.sessionId, prompt: "sesenta", status: "completed", result: ["Van sesenta.", ...many].join("\n\n") },
  });
  const items = Array.from({ length: 60 }, (_, i) => ({
    index: i,
    mail: { to: `c${i}@colegio.edu`, subject: `Asunto ${i}`, body: "Buenos días." },
  }));
  const res = await post({ action: "send", items }, { botId: run.botId, runId: big.id });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.count, 60);
  // Four hours over sixty is four minutes apart, which fits the window it came from.
  assert.equal(body.everyMs, 4 * 60_000);
  assert.equal(body.spillsToTomorrow, new Date(body.firstAt).toDateString() !== new Date(body.lastAt).toDateString());
});

test("only the ones whose turn has come are handed over, in order", () => {
  const state = parseMailState(
    JSON.stringify({
      0: { status: "scheduled", mode: "send", mail: { to: "a@x.com", subject: "", body: "b" }, at: "2026-12-13T08:00:00.000Z" },
      1: { status: "scheduled", mode: "send", mail: { to: "b@x.com", subject: "", body: "b" }, at: "2026-12-13T09:00:00.000Z" },
      2: { status: "discarded" },
    }),
  );
  const due = dueScheduled(state, new Date("2026-12-13T08:30:00.000Z"));
  assert.deepEqual(
    due.map((d) => d.index),
    [0],
    "the second one is not due yet, and a discarded card is never due",
  );
  assert.deepEqual(
    dueScheduled(state, new Date("2026-12-13T10:00:00.000Z")).map((d) => d.index),
    [0, 1],
    "oldest turn first",
  );
});

test("an email whose send failed can be discarded, one that is going out cannot", async () => {
  const run = await prisma.botRun.findUniqueOrThrow({ where: { id: runId } });
  const handedTo = async (status: string) => {
    const send = await prisma.botRun.create({ data: { botId, sessionId: run.sessionId, prompt: "envía", status } });
    await prisma.botRun.update({
      where: { id: runId },
      data: { mailState: JSON.stringify({ 0: { status: "sent", runId: send.id, mode: "send" } }) },
    });
  };

  await handedTo("running");
  assert.equal((await post({ index: 0, action: "discard" })).status, 409);

  await handedTo("error");
  assert.equal((await post({ index: 0, action: "discard" })).status, 200);
  assert.deepEqual(await stateNow(), { 0: { status: "discarded" } });
});

test("an email waiting its turn can be taken back, and the rest still go", async () => {
  assert.equal((await post({ action: "send", items: itemsOf(0, 1, 2) })).status, 200);
  assert.equal((await post({ index: 1, action: "discard" })).status, 200);

  const state = await stateNow();
  assert.equal(state[1]?.status, "discarded");
  assert.equal(state[0]?.status, "scheduled");
  assert.equal(state[2]?.status, "scheduled");
  // Taken back, not sent ahead of its turn.
  assert.equal((await post({ index: 0, action: "send", mail: itemsOf(0)[0]!.mail })).status, 409);
});
