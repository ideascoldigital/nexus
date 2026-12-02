import { strict as assert } from "node:assert";
import { test } from "node:test";

import { isSessionId, parseSessionHello, Scrollback, sessionHello } from "./sessions";

test("a session id is a short token, never a path or flag", () => {
  assert.ok(isSessionId("t1-abcdEFGH_42"));
  assert.ok(!isSessionId("short"));
  assert.ok(!isSessionId("../../etc/passwd"));
  assert.ok(!isSessionId("--rm -rf"));
  assert.ok(!isSessionId(null));
});

test("the scrollback keeps the tail, starting at a line break", () => {
  const sb = new Scrollback(20);
  sb.push("line one\n");
  sb.push("line two\n");
  sb.push("line three\n");
  assert.equal(sb.text(), "line three\n");
  assert.ok(sb.text().length <= 20);
});

test("the hello frame says whether the shell is new", () => {
  assert.deepEqual(parseSessionHello(sessionHello(true)), { fresh: true });
  assert.deepEqual(parseSessionHello(sessionHello(false)), { fresh: false });
  assert.equal(parseSessionHello("$ ls\r\n"), null);
});

test("terminal output reads as text: no colors, no redraws", async () => {
  const { plainOutput, lastLines } = await import("./sessions");
  const raw = "\x1b]0;title\x07\x1b[32m✓ compiled\x1b[0m\r\nDownloading 10%\rDownloading 100%\r\nerror TS2304: x\r\n";
  assert.equal(plainOutput(raw), "✓ compiled\nDownloading 100%\nerror TS2304: x\n");
  assert.equal(lastLines("a\nb\nc\n\n", 2), "b\nc");
});
