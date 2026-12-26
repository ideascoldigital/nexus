import assert from "node:assert/strict";
import { test } from "node:test";

import { RESUME_TAG, isNexusNotice } from "./nexus-cards";
import { planResume, resumePrompt, RESUME_MAX_AGE_MS } from "./nexus-resume";

const now = Date.UTC(2026, 11, 26, 18, 0, 0);
const at = (msAgo: number) => new Date(now - msAgo);

test("a recent message is resumed; an old one is not", () => {
  assert.equal(planResume({ prompt: "haz el deploy", startedAt: at(60_000), createdAt: at(120_000) }, now), "resume");
  assert.equal(planResume({ prompt: "x", startedAt: null, createdAt: at(1000) }, now), "resume");
  assert.equal(planResume({ prompt: "x", startedAt: at(RESUME_MAX_AGE_MS + 1), createdAt: at(RESUME_MAX_AGE_MS + 5) }, now), "old");
});

test("a continuation that was cut off again is not resumed a second time", () => {
  assert.equal(planResume({ prompt: resumePrompt("haz el deploy"), startedAt: at(1000), createdAt: at(2000) }, now), "again");
});

test("what Nexus wrote itself is not the user's work", () => {
  assert.equal(planResume({ prompt: "[nexux:sandbox] The sandbox is up", startedAt: at(1000), createdAt: at(2000) }, now), "notice");
  assert.equal(planResume({ prompt: "[nexux:notice]", startedAt: at(1000), createdAt: at(2000) }, now), "notice");
});

test("the continuation carries the request, tells Claude not to repeat what took effect, and is hidden in the chat", () => {
  const p = resumePrompt("sube la landing a producción");
  assert.ok(p.startsWith(RESUME_TAG));
  assert.match(p, /sube la landing a producción/);
  assert.match(p, /do not repeat a step that already took effect/);
  assert.equal(isNexusNotice(p), true);
  // A very long request is cut, not sent whole.
  assert.ok(resumePrompt("a".repeat(10_000)).length < 4000);
});
