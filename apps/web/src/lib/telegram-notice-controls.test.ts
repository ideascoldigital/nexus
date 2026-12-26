import { strict as assert } from "node:assert";
import { after, before, test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
import { prisma } from "@nexux/db";

import { controlsView, destroyConfirmView, onFor, sandboxAction, toggleSandbox } from "./telegram-controls";
import { earnsNotice, noticeFor, QUIET_BELOW_MS, type NoticeRun } from "./telegram-run-notice";

const run = (o: Partial<NoticeRun> = {}): NoticeRun => ({
  id: "r1",
  status: "completed",
  needsInput: false,
  result: "Listo.",
  error: null,
  durationMs: 90_000,
  botId: "b1",
  conversationId: "c1",
  botName: "acme chat",
  projectName: "acme",
  title: "deploy",
  standalone: false,
  ...o,
});

test("a run earns a message when it failed, asks something, or took a while — not when it was quick", () => {
  assert.equal(earnsNotice({ status: "error", needsInput: false, durationMs: 100 }), true);
  assert.equal(earnsNotice({ status: "completed", needsInput: true, durationMs: 100 }), true);
  assert.equal(earnsNotice({ status: "completed", needsInput: false, durationMs: QUIET_BELOW_MS }), true);
  assert.equal(earnsNotice({ status: "completed", needsInput: false, durationMs: QUIET_BELOW_MS - 1 }), false);
  assert.equal(earnsNotice({ status: "completed", needsInput: false, durationMs: null }), false);
  assert.equal(earnsNotice({ status: "canceled", needsInput: false, durationMs: 999_999 }), false);
  assert.equal(earnsNotice({ status: "running", needsInput: false, durationMs: 999_999 }), false);
});

test("the notice names the conversation, shows the choices as buttons and offers to chat there", () => {
  const n = noticeFor(
    run({ needsInput: true, result: 'Hecho.\n\n```choices\n{"question":"¿Publico?","options":["Sí","No"]}\n```' }),
    false,
  );
  assert.match(n.text, /acme · deploy<\/b> · needs you/);
  assert.match(n.text, /Hecho\./);
  assert.match(n.text, /¿Publico\?/);
  assert.match(n.text, /#conv_c1/);
  assert.deepEqual(n.keyboard.slice(0, 2).map((r) => r[0].text), ["Sí", "No"]);
  assert.deepEqual(n.keyboard.at(-1)?.map((b) => b.text), ["📂 Open", "💬 Chat here"]);
  // Already chatting with it: just a look.
  assert.deepEqual(noticeFor(run(), true).keyboard.at(-1)?.map((b) => b.text), ["📂 Open"]);
});

test("a failure says why; a bot with its own computer is tagged as one", () => {
  const f = noticeFor(run({ status: "error", error: "Docker is not running", result: null }), false);
  assert.match(f.text, /failed/);
  assert.match(f.text, /Docker is not running/);
  const b = noticeFor(run({ standalone: true, conversationId: null, projectName: null, title: null, botName: "Redactor" }), false);
  assert.match(b.text, /🤖 Redactor/);
  assert.match(b.text, /#bot_b1/);
});

test("a sandbox gets the button for what can be done to it", () => {
  const at = new Date(Date.now() - 5 * 3_600_000);
  const base = { id: "s1", name: "dev-box", createdAt: at };
  assert.match(sandboxAction({ ...base, provider: "local", status: "running" }).text, /⏸ Pause/);
  assert.match(sandboxAction({ ...base, provider: "local", status: "paused" }).text, /▶ Resume/);
  const cloud = sandboxAction({ ...base, provider: "aws", status: "running" });
  assert.match(cloud.text, /🗑 Destroy · dev-box \(5 h\)/);
  assert.equal(cloud.callback_data, "nx:d:s1");
  assert.match(sandboxAction({ ...base, provider: "local", status: "creating" }).text, /creating/);
  assert.equal(onFor(new Date(Date.now() - 10 * 60_000)), "<1 h");
  assert.equal(onFor(new Date(Date.now() - 72 * 3_600_000)), "3 d");
});

let sandbox: { id: string; cloud: string; project: string; other: string };
before(async () => {
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  const project = await prisma.project.create({ data: { name: "acme", workspaceId: "ws-default" } });
  const other = await prisma.project.create({ data: { name: "other", workspaceId: "ws-default" } });
  const local = await prisma.sandbox.create({ data: { projectId: project.id, name: "devbox", provider: "local", region: "r", size: "s", workDir: "/w", status: "creating" } });
  const cloud = await prisma.sandbox.create({ data: { projectId: project.id, name: "cloudbox", provider: "aws", region: "r", size: "s", workDir: "/w", status: "running" } });
  sandbox = { id: local.id, cloud: cloud.id, project: project.id, other: other.id };
});
after(() => undefined);

test("the controls list sandboxes in scope with their buttons, and a destroy asks twice", async () => {
  const all = await controlsView(null);
  assert.match(all.text, /devbox/);
  assert.match(all.text, /cloudbox/);
  assert.ok(all.keyboard.some((r) => r[0].callback_data === `nx:d:${sandbox.cloud}`));
  const mine = await controlsView(new Set([sandbox.project]));
  assert.match(mine.text, /cloudbox/);
  const theirs = await controlsView(new Set([sandbox.other]));
  assert.doesNotMatch(theirs.text, /cloudbox/);

  const confirm = await destroyConfirmView(null, sandbox.cloud);
  assert.match(confirm!.text, /Destroy <code>cloudbox<\/code>/);
  assert.deepEqual(confirm!.keyboard.map((r) => r[0].callback_data), [`nx:y:${sandbox.cloud}`, "nx:b"]);
  assert.equal(await destroyConfirmView(new Set([sandbox.other]), sandbox.cloud), null);
});

test("pausing refuses what is not running or not yours, with a toast and no change", async () => {
  assert.match((await toggleSandbox(null, sandbox.id)).toast, /creating/);
  assert.equal((await toggleSandbox(new Set([sandbox.other]), sandbox.id)).toast, "Sandbox not found.");
});
