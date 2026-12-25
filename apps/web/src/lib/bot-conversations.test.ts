import assert from "node:assert/strict";
import test from "node:test";

import {
  branchFor,
  byAttention,
  conversationState,
  freePort,
  isFinished,
  renderWorkplaceNote,
  titleFrom,
} from "./bot-conversations";

const run = (o: Partial<{ status: string; needsInput: boolean; createdAt: string; finishedAt: string | null }> = {}) => ({
  status: "completed",
  needsInput: false,
  createdAt: "2026-12-19T10:00:00Z",
  finishedAt: "2026-12-19T10:01:00Z",
  ...o,
});

test("a conversation with something queued or running is working, whatever its last reply said", () => {
  assert.equal(conversationState({ active: 1, last: run({ needsInput: true }), lastReadAt: null }), "working");
});

test("a reply that asks something waits for you until you have read it", () => {
  assert.equal(conversationState({ active: 0, last: run({ needsInput: true }), lastReadAt: "2026-12-19T10:00:30Z" }), "waiting");
  assert.equal(conversationState({ active: 0, last: run({ needsInput: true }), lastReadAt: null }), "waiting");
  assert.equal(conversationState({ active: 0, last: run({ needsInput: true }), lastReadAt: "2026-12-19T11:00:00Z" }), "quiet");
});

test("a reply that landed after you last looked is unread; before, quiet", () => {
  assert.equal(conversationState({ active: 0, last: run(), lastReadAt: "2026-12-19T10:00:30Z" }), "unread");
  assert.equal(conversationState({ active: 0, last: run(), lastReadAt: "2026-12-19T10:02:00Z" }), "quiet");
  assert.equal(conversationState({ active: 0, last: null, lastReadAt: null }), "quiet");
});

test("a failed run that was never read counts as unread, so its error is seen", () => {
  assert.equal(conversationState({ active: 0, last: run({ status: "error" }), lastReadAt: null }), "unread");
});

test("attention order: waiting, unread, working, quiet — then the most recent first", () => {
  const list = [
    { id: "quiet-new", state: "quiet" as const, lastActivityAt: "2026-12-19T12:00:00Z" },
    { id: "working", state: "working" as const, lastActivityAt: "2026-12-19T09:00:00Z" },
    { id: "waiting", state: "waiting" as const, lastActivityAt: "2026-12-18T09:00:00Z" },
    { id: "unread", state: "unread" as const, lastActivityAt: "2026-12-19T08:00:00Z" },
    { id: "quiet-old", state: "quiet" as const, lastActivityAt: "2026-12-10T12:00:00Z" },
  ];
  assert.deepEqual(
    [...list].sort(byAttention).map((c) => c.id),
    ["waiting", "unread", "working", "quiet-new", "quiet-old"],
  );
});

test("bulk done takes finished ones only: never working, waiting or never used", () => {
  assert.equal(isFinished("unread", 3), true);
  assert.equal(isFinished("quiet", 1), true);
  assert.equal(isFinished("working", 2), false);
  assert.equal(isFinished("waiting", 2), false);
  assert.equal(isFinished("quiet", 2, true), false, "a question you read still waits for an answer");
  assert.equal(isFinished("quiet", 0), false);
});

test("the title is the first line of the first message, cut at a word", () => {
  assert.equal(titleFrom("\n  Arregla el login con Google  \nen Safari"), "Arregla el login con Google");
  const long = "Agrega al seed la historia psicopedagógica de tres estudiantes con sus notas y observaciones";
  const t = titleFrom(long)!;
  assert.ok(t.endsWith("…") && t.length <= 61 && !t.slice(0, -1).endsWith(" "));
  assert.ok(long.startsWith(t.slice(0, -1)));
});

test("hidden prompts name nothing", () => {
  assert.equal(titleFrom("[intro] The user just created a project chat"), null);
  assert.equal(titleFrom("   "), null);
});

test("a branch is readable, ASCII and unique per conversation", () => {
  assert.equal(branchFor("Llave SSH de omarchy", "cmabc123XYZ789"), "nexus/llave-ssh-de-omarchy-xyz789");
  assert.equal(branchFor("Migración: ¿qué pasó?", "c1234567890"), "nexus/migracion-que-paso-567890");
  assert.equal(branchFor(null, "cAAAAAA"), "nexus/aaaaaa");
  assert.ok(!branchFor("x".repeat(80) + " -- y", "c999999").includes("--"));
});

test("ports: the first one free from the base, skipping nulls", () => {
  assert.equal(freePort([]), 3001);
  assert.equal(freePort([3001, null, 3002, 3004]), 3003);
});

test("the checkout's conversation is told nothing; a worktree's is told where it is and its port", () => {
  assert.equal(renderWorkplaceNote({ branch: null, worktree: false, port: null }), null);
  const note = renderWorkplaceNote({ branch: "nexus/x-123456", worktree: true, port: 3002 })!;
  assert.match(note, /nexus\/x-123456/);
  assert.match(note, /PORT=3002/);
});
