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
