import { strict as assert } from "node:assert";
import { test } from "node:test";

import { buildStatusSummary, clip, cpuPercent, formatBytes, formatUsd, type StatusInput } from "./status-summary";

const idle: StatusInput = { conversations: [], claudeSpendToday: 0, sandboxes: [], cpuPercent: 3.4, rssBytes: 412 * 1024 * 1024 };

test("an idle Nexus is an icon: no title, no badge", () => {
  const s = buildStatusSummary(idle);
  assert.equal(s.title, "");
  assert.equal(s.badge, 0);
  assert.match(s.tooltip, /0 working, 0 sandboxes, CPU 3%, 412 MB/);
});

test("the title counts conversations and sandboxes, and the badge only conversations", () => {
  const s = buildStatusSummary({
    ...idle,
    conversations: [{ name: "acme", where: "host" }, { name: "Bot", where: "bot" }, { name: "x", where: "host" }],
    sandboxes: [{ name: "devbox", provider: "local" }, { name: "dev2", provider: "civo" }],
  });
  assert.equal(s.title, "3 · 2 sb");
  assert.equal(s.badge, 3);
  assert.ok(s.lines.some((l) => l.text === "devbox (local)"));
});

test("a long list is cut with a count of the rest", () => {
  const conversations = Array.from({ length: 8 }, (_, i) => ({ name: `c${i}`, where: "host" }));
  const s = buildStatusSummary({ ...idle, conversations });
  assert.ok(s.lines.some((l) => l.text === "+3 more"));
});

test("unreadable CPU shows a dash, never zero", () => {
  assert.match(buildStatusSummary({ ...idle, cpuPercent: null }).lines.at(-1)!.text, /CPU — ·/);
});

test("formatters", () => {
  assert.equal(formatBytes(2 * 1024 ** 3), "2.0 GB");
  assert.equal(formatBytes(NaN), "—");
  assert.equal(formatUsd(0), "$0");
  assert.equal(formatUsd(1.234), "$1.23");
  assert.equal(formatUsd(42.4), "$42");
  assert.equal(clip("a".repeat(100)).length, 48);
});

test("cpu between samples is cpu time over wall time", () => {
  // 500 ms of cpu (user+system, in µs) over 1000 ms of wall clock = 50%.
  const a = { user: 0, system: 0, atMs: 0 };
  const b = { user: 400_000, system: 100_000, atMs: 1000 };
  assert.equal(cpuPercent(a, b), 50);
  assert.equal(cpuPercent(b, a), null);
});
