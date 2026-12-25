import { strict as assert } from "node:assert";
import { test } from "node:test";

import { botMood, type MoodSource } from "./bot-mood";

const base: MoodSource = { kind: "bot", activity: "idle", needsInput: false, conversations: null };
const conv = (id: string, state: "working" | "waiting" | "unread" | "quiet", settledAt: string | null = null) => ({ id, state, settledAt });

test("a bot with a computer sleeps only while it is off", () => {
  assert.equal(botMood({ ...base, activity: "off" }), "sleeping");
  assert.equal(botMood({ ...base, activity: "starting" }), "working");
  assert.equal(botMood({ ...base, activity: "working" }), "working");
  assert.equal(botMood({ ...base, activity: "error" }), "error");
  assert.equal(botMood({ ...base, activity: "idle" }), "idle");
  assert.equal(botMood({ ...base, activity: "idle", needsInput: true }), "waiting");
});

test("a chat has no computer, so it is never asleep: busy works, a question waits", () => {
  const chat: MoodSource = { ...base, kind: "nexus", activity: "off" };
  assert.equal(botMood(chat), "idle");
  assert.equal(botMood({ ...chat, busy: true }), "working");
  assert.equal(botMood({ ...chat, needsInput: true }), "waiting");
});

test("a project's face is its busiest open conversation; done ones do not count", () => {
  const p = (cs: ReturnType<typeof conv>[]): MoodSource => ({ ...base, kind: "nexus", activity: "off", conversations: cs });
  assert.equal(botMood(p([conv("a", "quiet"), conv("b", "waiting"), conv("c", "working")])), "working");
  assert.equal(botMood(p([conv("a", "quiet"), conv("b", "unread")])), "waiting");
  assert.equal(botMood(p([conv("a", "quiet"), conv("b", "working", "2026-12-24T00:00:00Z")])), "idle");
  assert.equal(botMood(p([])), "idle");
});

test("in a conversation, the face is that conversation's", () => {
  const p: MoodSource = { ...base, kind: "nexus", activity: "off", conversations: [conv("a", "quiet"), conv("b", "working")] };
  assert.equal(botMood(p, "a"), "idle");
  assert.equal(botMood(p, "b"), "working");
  assert.equal(botMood(p, "missing"), "working", "an unknown id falls back to the project");
});
