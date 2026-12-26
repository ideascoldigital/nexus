import assert from "node:assert/strict";
import { test } from "node:test";

import { localDay, startOfDay, summarizeUsage, type UsageRun } from "./tray-usage";

const now = new Date(2026, 11, 26, 15, 0, 0);
const run = (daysAgo: number, o: Partial<UsageRun> = {}): UsageRun => ({
  createdAt: new Date(startOfDay(now, daysAgo).getTime() + 10 * 3_600_000),
  costUsd: 1,
  inputTokens: 100,
  outputTokens: 50,
  cacheReadTokens: 1000,
  cacheWriteTokens: 10,
  model: "claude-opus",
  source: "acme",
  ...o,
});

test("today and the week add up apart", () => {
  const u = summarizeUsage([run(0), run(0, { costUsd: 2 }), run(3), run(9)], now);
  assert.equal(u.today.runs, 2);
  assert.equal(u.today.costUsd, 3);
  assert.equal(u.today.input, 200);
  assert.equal(u.today.output, 100);
  assert.equal(u.today.cacheRead, 2000);
  assert.equal(u.week.runs, 3);
  assert.equal(u.week.costUsd, 4);
});

test("seven days, oldest first, empty days kept", () => {
  const u = summarizeUsage([run(0), run(2)], now);
  assert.equal(u.days.length, 7);
  assert.equal(u.days[6].day, localDay(now));
  assert.equal(u.days[6].tokens, 150);
  assert.equal(u.days[4].tokens, 150);
  assert.equal(u.days[5].tokens, 0);
});

test("runs from before tokens were kept count as untracked, not as zero-token runs of zero cost", () => {
  const old = run(0, { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, model: null, costUsd: 5 });
  const u = summarizeUsage([old, run(0)], now);
  assert.equal(u.today.untracked, 1);
  assert.equal(u.today.costUsd, 6);
  assert.equal(u.today.input, 100);
});

test("who spent it: sources and models, costliest first, capped", () => {
  const runs = [
    run(0, { source: "api", costUsd: 5 }),
    run(0, { source: "web", costUsd: 1, model: "claude-haiku" }),
    run(0, { source: "api", costUsd: 2 }),
    ...["a", "b", "c", "d", "e"].map((s) => run(0, { source: s, costUsd: 0.1 })),
  ];
  const u = summarizeUsage(runs, now);
  assert.equal(u.bySource.length, 5);
  assert.deepEqual(u.bySource[0], { name: "api", runs: 2, costUsd: 7, tokens: 300 });
  assert.equal(u.bySource[1].name, "web");
  assert.equal(u.byModel[0].name, "claude-opus");
});

test("nothing ran: zeros, not NaN", () => {
  const u = summarizeUsage([], now);
  assert.equal(u.today.runs, 0);
  assert.equal(u.week.costUsd, 0);
  assert.equal(u.bySource.length, 0);
});
