import assert from "node:assert/strict";
import { test } from "node:test";

// Env setup must stay above every other import (activeWork reads @nexux/db).
import "../app/api/routes.test-setup";
import { prisma } from "@nexux/db";

import { activeWork } from "./active-work";
import { cancelRestartWhenIdle, restartScheduled, restartWhenIdle } from "./restart-when-idle";

test("it restarts only after work has been idle twice in a row, never while something runs", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const totals = [2, 0, 1, 0, 0];
  let restarted = 0;
  restartWhenIdle(() => restarted++, async () => ({ total: totals.shift() ?? 0 }));
  assert.equal(restartScheduled(), true);
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(5000);
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(restarted, 0, "busy, idle once, busy again: not yet");
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(5000);
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(restarted, 1);
  assert.equal(restartScheduled(), false, "it stops waiting once it restarted");
});

test("waiting can be cancelled", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let restarted = 0;
  restartWhenIdle(() => restarted++, async () => ({ total: 0 }));
  cancelRestartWhenIdle();
  t.mock.timers.tick(30_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(restarted, 0);
  assert.equal(restartScheduled(), false);
});

test("active work counts messages running or queued and names a few", async () => {
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  const project = await prisma.project.create({ data: { name: "acme", workspaceId: "ws-default" } });
  const bot = await prisma.bot.create({ data: { name: "acme chat", kind: "nexus", projectId: project.id, workspaceId: "ws-default" } });
  const session = await prisma.botSession.create({ data: { botId: bot.id, containerName: "t" } });
  const conv = await prisma.botConversation.create({ data: { botId: bot.id, title: "deploy" } });
  assert.equal((await activeWork()).total, 0);
  await prisma.botRun.create({ data: { botId: bot.id, sessionId: session.id, conversationId: conv.id, prompt: "x", status: "running" } });
  await prisma.botRun.create({ data: { botId: bot.id, sessionId: session.id, conversationId: conv.id, prompt: "y", status: "queued" } });
  await prisma.botRun.create({ data: { botId: bot.id, sessionId: session.id, conversationId: conv.id, prompt: "z", status: "completed" } });
  const w = await activeWork();
  assert.equal(w.runs, 2);
  assert.equal(w.total, 2);
  assert.deepEqual(w.names, ["acme · deploy"]);
});
