import assert from "node:assert/strict";
import { test } from "node:test";

import { navigationFor } from "./native-navigate";

const origin = "http://127.0.0.1:4123";

test("on the bots screen a conversation link is shown in place, with its conversation", () => {
  assert.deepEqual(navigationFor("/bots?bot=b1&conversation=c9", origin, "/bots"), {
    kind: "chat",
    link: { botId: "b1", conversationId: "c9" },
    path: "/bots?bot=b1&conversation=c9",
  });
  assert.deepEqual(navigationFor("/bots?bot=b1", origin, "/bots"), {
    kind: "chat",
    link: { botId: "b1", conversationId: null },
    path: "/bots?bot=b1",
  });
});

test("from another page it is a push, which opens the bots screen on that link", () => {
  assert.deepEqual(navigationFor("/bots?bot=b1&conversation=c9", origin, "/projects"), {
    kind: "push",
    path: "/bots?bot=b1&conversation=c9",
  });
  assert.deepEqual(navigationFor("/projects/p1", origin, "/bots"), { kind: "push", path: "/projects/p1" });
});

test("only a path of the app is followed", () => {
  for (const p of ["//evil.example/x", "https://evil.example", "bots", 3, null, undefined]) {
    assert.deepEqual(navigationFor(p, origin, "/bots"), { kind: "ignore" });
  }
});
