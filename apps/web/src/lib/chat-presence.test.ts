import { strict as assert } from "node:assert";
import { test } from "node:test";

import { PRESENCE_TTL_MS, isWatched, setPresence } from "./chat-presence";

test("a chat is watched while a window says so, and not once it stops", () => {
  const s = new Map();
  setPresence("w1", "bot-a", 1000, s);
  assert.equal(isWatched("bot-a", 1000, s), true);
  assert.equal(isWatched("bot-b", 1000, s), false);
  assert.equal(isWatched("bot-a", 1000 + PRESENCE_TTL_MS + 1, s), false, "it went quiet");
  setPresence("w1", null, 2000, s);
  assert.equal(isWatched("bot-a", 2000, s), false, "it said it stopped");
});

test("windows count on their own: one leaving does not end another's look", () => {
  const s = new Map();
  setPresence("w1", "bot-a", 1000, s);
  setPresence("w2", "bot-a", 1000, s);
  setPresence("w1", "bot-b", 2000, s);
  assert.equal(isWatched("bot-a", 2000, s), true);
  assert.equal(isWatched("bot-b", 2000, s), true);
});

test("windows that went quiet are forgotten", () => {
  const s = new Map();
  setPresence("old", "bot-a", 0, s);
  setPresence("new", "bot-b", PRESENCE_TTL_MS + 10, s);
  assert.deepEqual([...s.keys()], ["new"]);
});
