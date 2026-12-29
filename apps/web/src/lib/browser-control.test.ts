import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { browserPrefs, cleanProfileName, parsePrefs } from "@/lib/browser-prefs";
import { answerBrowserCommand, browserAttached, runBrowserCommand, takeBrowserCommand } from "@/lib/browser-control";
import { backScript, clickScript, evalScript, snapshotScript, typeScript, typingPace } from "@/lib/browser-scripts";
import { browserUrl, commandFor } from "@/services/browser-tool";

test("a profile name is plain and short, and never the reserved one", () => {
  assert.equal(cleanProfileName("  Work <b>  "), "Work b");
  assert.equal(cleanProfileName("Incognito"), null);
  assert.equal(cleanProfileName("   "), null);
  assert.equal(cleanProfileName("x".repeat(80))?.length, 40);
});

test("stored prefs are made to hold together", () => {
  assert.deepEqual(parsePrefs(null), { links: "system", profiles: [], profile: "" });
  assert.deepEqual(parsePrefs("not json"), { links: "system", profiles: [], profile: "" });
  const p = parsePrefs(JSON.stringify({ links: "ask", profiles: ["Work", "Work", "incognito", 5], profile: "Gone" }));
  assert.deepEqual(p, { links: "ask", profiles: ["Work"], profile: "" });
  assert.equal(parsePrefs(JSON.stringify({ profiles: ["Work"], profile: "Work" })).profile, "Work");
  assert.equal(parsePrefs(JSON.stringify({ profile: "incognito" })).profile, "incognito");
  assert.equal(browserPrefs.getServerSnapshot().links, "system");
});

test("every script the chat can send is valid JavaScript", () => {
  const scripts = [
    snapshotScript(),
    clickScript({ ref: 3 }),
    clickScript({ text: 'Sign "in"' }),
    typeScript({ selector: "input[name=q]" }, "it's `a` \"test\"", true),
    evalScript("document.title"),
    evalScript("const a = 1;\nreturn a + 1;"),
    backScript(),
  ];
  for (const s of scripts) assert.doesNotThrow(() => new (Object.getPrototypeOf(async function () {}).constructor)(`return ${s}`), s.slice(0, 60));
});

test("an eval of one expression answers with it; a body answers with its return", async () => {
  const run = (code: string) => runInNewContext(evalScript(code), { document: { title: "T" } }) as Promise<unknown>;
  assert.equal(await run("document.title"), "T");
  assert.equal(await run("document.title;"), "T");
  assert.equal(await run("const a = 2;\nreturn a * 3;"), 6);
});

test("typing is paced for the person to watch, and never takes long", () => {
  assert.deepEqual(typingPace(10), { step: 1, delay: 45 });
  for (const n of [1, 10, 80, 81, 500, 5000]) {
    const { step, delay } = typingPace(n);
    assert.ok(Math.ceil(n / step) * delay <= 2600, `${n} chars`);
  }
  assert.ok(typingPace(5000).step > 1);
});

test("Nexus's cursor never takes the person's clicks, and an eval still answers where it cannot be drawn", async () => {
  for (const s of [clickScript({ ref: 1 }), typeScript({ ref: 1 }, "x", false), snapshotScript(), backScript()]) {
    assert.ok(s.includes("pointer-events:none"));
  }
  // No window here: the cursor is skipped, the chat's value still comes back.
  assert.equal(await (runInNewContext(evalScript("1 + 1"), {}) as Promise<unknown>), 2);
});

test("the chat's text is data inside the script, never code", () => {
  const s = clickScript({ text: '"});alert(1);({"' });
  assert.ok(s.includes(JSON.stringify({ text: '"});alert(1);({"' })));
});

test("a call becomes a command, or says what is missing", () => {
  assert.deepEqual(commandFor({ action: "open", url: "localhost:3000", profile: "incognito" }), {
    kind: "open",
    url: "http://localhost:3000/",
    profile: "incognito",
  });
  assert.ok("error" in commandFor({ action: "open", url: "file:///etc/passwd" }));
  assert.ok("error" in commandFor({ action: "open" }));
  assert.ok("error" in commandFor({ action: "click" }));
  assert.ok("error" in commandFor({ action: "type", ref: 1 }));
  assert.ok("error" in commandFor({ action: "eval", script: "  " }));
  assert.equal((commandFor({ action: "snapshot" }) as { kind: string }).kind, "script");
  assert.equal(browserUrl("javascript:alert(1)"), null);
  assert.equal(browserUrl("https://example.com/a?b=1"), "https://example.com/a?b=1");
});

test("nothing is sent when no page is attached; a command reaches the page and its answer returns", async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g.__nexuxBrowserControl;
  assert.equal(browserAttached(), false);
  const none = await runBrowserCommand({ kind: "status" });
  assert.equal(none.ok, false);
  assert.match(none.error ?? "", /No integrated browser/);

  // The page polls (and so is attached), then the chat asks.
  const polled = takeBrowserCommand(2000);
  assert.equal(browserAttached(), true);
  const asked = runBrowserCommand({ kind: "reload" }, 2000);
  const got = await polled;
  assert.equal(got?.command.kind, "reload");
  assert.equal(answerBrowserCommand(got!.id, { ok: true, value: { done: 1 } }), true);
  assert.deepEqual(await asked, { ok: true, value: { done: 1 } });
  assert.equal(answerBrowserCommand(got!.id, { ok: true }), false);
  // An idle poll ends empty.
  assert.equal(await takeBrowserCommand(20), null);
});
