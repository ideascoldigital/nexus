import { strict as assert } from "node:assert";
import { test } from "node:test";

import { buildStatusSummary, clip, cpuPercent, formatBytes, type StatusInput } from "./status-summary";
import { DEFAULT_TRAY_PREFS, parseTrayPrefs } from "./tray-prefs";

const idle: StatusInput = {
  conversations: [],
  needsYou: 0,
  sandboxes: [],
  cpuPercent: 3.4,
  rssBytes: 412 * 1024 * 1024,
  density: "normal",
  notifySandbox: true,
};

test("normal density: the count, the sandboxes and this app's load", () => {
  assert.equal(buildStatusSummary(idle).title, "0 · 3% / 412 MB");
  const s = buildStatusSummary({
    ...idle,
    conversations: [{ name: "acme", where: "host" }, { name: "Bot", where: "bot" }, { name: "x", where: "host" }],
    sandboxes: [{ name: "devbox", provider: "local", hours: 1 }, { name: "dev2", provider: "civo", hours: 2 }],
  });
  assert.equal(s.title, "3 · 2 sb · 3% / 412 MB");
  assert.equal(s.badge, 3);
  assert.equal(s.level, "ok");
});

test("what waits for you counts, and turns the icon amber", () => {
  const s = buildStatusSummary({ ...idle, needsYou: 2, conversations: [{ name: "a", where: "host" }] });
  assert.equal(s.title.split(" · ")[0], "3");
  assert.equal(s.level, "warn");
  assert.match(s.tooltip, /2 waiting for you/);
});

test("minimal density is the icon and one number", () => {
  assert.equal(buildStatusSummary({ ...idle, density: "minimal" }).title, "");
  assert.equal(buildStatusSummary({ ...idle, density: "minimal", conversations: [{ name: "a", where: "host" }] }).title, "1");
  // Waiting for you outranks working.
  assert.equal(
    buildStatusSummary({ ...idle, density: "minimal", needsYou: 2, conversations: [{ name: "a", where: "host" }] }).title,
    "2",
  );
});

test("a cloud sandbox left on for hours warns once, only if switched on; a local one never", () => {
  const sandboxes = [
    { name: "lumi-staging", provider: "civo", hours: 5.2 },
    { name: "xtruct-api", provider: "local", hours: 30 },
  ];
  const on = buildStatusSummary({ ...idle, sandboxes });
  assert.equal(on.level, "warn");
  assert.deepEqual(on.alerts.map((a) => a.key), ["sandbox:lumi-staging"]);
  assert.match(on.alerts[0].body, /5 h/);
  const off = buildStatusSummary({ ...idle, sandboxes, notifySandbox: false });
  assert.equal(off.alerts.length, 0);
  assert.equal(off.level, "warn");
});

test("the hover text lists what works, cut after three", () => {
  const conversations = Array.from({ length: 5 }, (_, i) => ({ name: `c${i}`, where: "host" }));
  const t = buildStatusSummary({ ...idle, conversations }).tooltip;
  assert.match(t, /^Nexus — 5 working\n {2}• c0 — host\n {2}• c1 — host\n {2}• c2 — host\n {2}\+2 more\nSandboxes: none\nCPU 3% · 412 MB$/);
});

test("unreadable CPU shows a dash, never zero", () => {
  assert.match(buildStatusSummary({ ...idle, cpuPercent: null }).title, /— \/ 412 MB/);
});

test("formatters", () => {
  assert.equal(formatBytes(2 * 1024 ** 3), "2.0 GB");
  assert.equal(formatBytes(NaN), "—");
  assert.equal(clip("a".repeat(100)).length, 48);
});

test("cpu between samples is cpu time over wall time", () => {
  // 500 ms of cpu (user+system, in µs) over 1000 ms of wall clock = 50%.
  const a = { user: 0, system: 0, atMs: 0 };
  const b = { user: 400_000, system: 100_000, atMs: 1000 };
  assert.equal(cpuPercent(a, b), 50);
  assert.equal(cpuPercent(b, a), null);
});

test("prefs: a missing or broken value is the default, an old one keeps what it says", () => {
  assert.deepEqual(parseTrayPrefs(null), DEFAULT_TRAY_PREFS);
  assert.deepEqual(parseTrayPrefs("{not json"), DEFAULT_TRAY_PREFS);
  assert.deepEqual(parseTrayPrefs('{"density":"minimal","notifySandbox":false}'), { density: "minimal", notifySandbox: false });
  assert.equal(parseTrayPrefs('{"density":"giant"}').density, "normal");
});
