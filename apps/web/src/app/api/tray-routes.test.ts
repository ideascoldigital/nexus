import assert from "node:assert/strict";
import { test } from "node:test";

import "./workspace-routes.test-setup";
import { NextRequest } from "next/server";
import { prisma } from "@nexux/db";

import { GET as trayGet } from "./tray/route";
import { GET as prefsGet, POST as prefsPost } from "./tray/prefs/route";
import { GET as statusGet } from "./status-summary/route";

const post = (body: unknown) =>
  new NextRequest("http://x/p", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

test("the popover lists what waits for you first, then what works, and sandboxes with their kind", async () => {
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  const project = await prisma.project.create({ data: { name: "landing", workspaceId: "ws-default" } });
  const bot = await prisma.bot.create({ data: { name: "landing chat", kind: "nexus", projectId: project.id, workspaceId: "ws-default" } });
  const session = await prisma.botSession.create({ data: { botId: bot.id, containerName: "t" } });
  const working = await prisma.botConversation.create({ data: { botId: bot.id, title: "barra superior" } });
  const waiting = await prisma.botConversation.create({ data: { botId: bot.id, title: "deploy" } });
  await prisma.botRun.create({ data: { botId: bot.id, sessionId: session.id, conversationId: working.id, prompt: "x", status: "running" } });
  await prisma.botRun.create({
    data: { botId: bot.id, sessionId: session.id, conversationId: waiting.id, prompt: "y", status: "completed", needsInput: true, result: "¿Apruebo el deploy?", finishedAt: new Date(), costUsd: 0.5, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 5000, model: "claude-opus-5-5" },
  });
  await prisma.sandbox.create({ data: { projectId: project.id, name: "lumi-staging", provider: "civo", region: "r", size: "s", workDir: "/w", status: "running", createdAt: new Date(Date.now() - 5 * 3_600_000) } });
  await prisma.sandbox.create({ data: { projectId: project.id, name: "xtruct-api", provider: "local", region: "r", size: "s", workDir: "/w", status: "running" } });

  const data = await (await trayGet()).json();
  assert.deepEqual(data.sessions.map((s: { state: string }) => s.state), ["needs", "working"]);
  assert.equal(data.sessions[0].snippet, "¿Apruebo el deploy?");
  assert.equal(data.needs, 1);
  assert.equal(data.usage.today.costUsd, 0.5);
  assert.equal(data.usage.today.input, 1000);
  assert.equal(data.usage.today.output, 200);
  assert.equal(data.usage.today.cacheRead, 5000);
  assert.equal(data.usage.byModel[0].name, "claude-opus-5-5");
  assert.equal(data.usage.days.length, 7);
  assert.equal(data.working, 1);
  const cloud = data.sandboxes.find((s: { name: string }) => s.name === "lumi-staging");
  assert.equal(cloud.cloud, true);
  assert.ok(cloud.hours >= 5);
  assert.equal(data.sandboxes.find((s: { name: string }) => s.name === "xtruct-api").cloud, false);
});

test("the status poll turns amber for a waiting conversation and a long cloud sandbox, and feeds the charts", async () => {
  const summary = await (await statusGet()).json();
  assert.equal(summary.level, "warn");
  assert.ok(summary.alerts.some((a: { key: string }) => a.key === "sandbox:lumi-staging"));
  const after = await (await trayGet()).json();
  assert.ok(after.history.length >= 1);
});

test("prefs save per key and survive a bad value", async () => {
  assert.deepEqual(await (await prefsGet()).json(), { density: "normal", notifySandbox: true });
  await prefsPost(post({ density: "minimal" }));
  assert.deepEqual(await (await prefsPost(post({ notifySandbox: false }))).json(), { density: "minimal", notifySandbox: false });
  const summary = await (await statusGet()).json();
  assert.ok(!summary.alerts.some((a: { key: string }) => a.key.startsWith("sandbox:")));
  assert.equal((await prefsPost(new NextRequest("http://x/p", { method: "POST", body: "nope" }))).status, 400);
});
