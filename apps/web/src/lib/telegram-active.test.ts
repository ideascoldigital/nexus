import assert from "node:assert/strict";
import { test } from "node:test";

// Env setup must stay above every other import (throwaway SQLite for @nexux/db).
import "../app/api/routes.test-setup";
import { parseActive, sameActive } from "./telegram-active";

test("a stored target is read back; anything else is nothing", () => {
  assert.deepEqual(parseActive(JSON.stringify({ k: "conv", id: "abc123" })), { k: "conv", id: "abc123" });
  assert.deepEqual(parseActive(JSON.stringify({ k: "bot", id: "b_1-x" })), { k: "bot", id: "b_1-x" });
  for (const bad of [null, undefined, "", "x", "{}", JSON.stringify({ k: "nope", id: "a" }), JSON.stringify({ k: "conv", id: "../x" }), JSON.stringify({ k: "conv" })]) {
    assert.equal(parseActive(bad as string | null | undefined), null);
  }
});

test("same target compares by kind and id", () => {
  assert.equal(sameActive({ k: "conv", id: "a" }, { k: "conv", id: "a" }), true);
  assert.equal(sameActive({ k: "conv", id: "a" }, { k: "proj", id: "a" }), false);
  assert.equal(sameActive(null, { k: "conv", id: "a" }), false);
});
