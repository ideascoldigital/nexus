import assert from "node:assert/strict";
import { test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
process.env.NEXUX_NEXUS_CHAT_RUNNER = "off"; // queue messages, never start Claude
import { prisma } from "@nexux/db";

import { RESUME_TAG } from "./nexus-cards";
import { recoverNexusChats } from "./nexus-assistant";

async function chat(name: string) {
  const project = await prisma.project.create({ data: { name, workspaceId: "ws-default" } });
  const bot = await prisma.bot.create({ data: { name: `${name} chat`, kind: "nexus", projectId: project.id, workspaceId: "ws-default" } });
  const session = await prisma.botSession.create({ data: { botId: bot.id, containerName: "nexus-host", status: "host" } });
  const conv = await prisma.botConversation.create({ data: { botId: bot.id, title: "deploy" } });
  return { bot, session, conv };
}

test("a restart cuts a message: it is closed as interrupted and a continuation is queued in the same conversation", async () => {
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  const a = await chat("acme");
  const cut = await prisma.botRun.create({
    data: { botId: a.bot.id, sessionId: a.session.id, conversationId: a.conv.id, prompt: "sube la landing", status: "running", startedAt: new Date() },
  });
  await recoverNexusChats();

  const closed = await prisma.botRun.findUniqueOrThrow({ where: { id: cut.id } });
  assert.equal(closed.status, "error");
  assert.match(closed.error ?? "", /picking it back up/);
  const next = await prisma.botRun.findFirstOrThrow({ where: { conversationId: a.conv.id, status: "queued" } });
  assert.ok(next.prompt.startsWith(RESUME_TAG));
  assert.match(next.prompt, /sube la landing/);

  // The continuation is cut off too (another restart): it is not resumed again, and says to ask again.
  await prisma.botRun.update({ where: { id: next.id }, data: { status: "running", startedAt: new Date() } });
  await recoverNexusChats();
  const again = await prisma.botRun.findUniqueOrThrow({ where: { id: next.id } });
  assert.match(again.error ?? "", /Ask again/);
  assert.equal(await prisma.botRun.count({ where: { conversationId: a.conv.id, status: "queued" } }), 0);
});

test("a message from long ago is not resumed", async () => {
  const b = await chat("old");
  const long = new Date(Date.now() - 24 * 3_600_000);
  const cut = await prisma.botRun.create({
    data: { botId: b.bot.id, sessionId: b.session.id, conversationId: b.conv.id, prompt: "ayer", status: "running", startedAt: long, createdAt: long },
  });
  await recoverNexusChats();
  const closed = await prisma.botRun.findUniqueOrThrow({ where: { id: cut.id } });
  assert.match(closed.error ?? "", /Ask again/);
  assert.equal(await prisma.botRun.count({ where: { conversationId: b.conv.id, status: "queued" } }), 0);
});
