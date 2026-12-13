import assert from "node:assert/strict";
import test from "node:test";

import { budgetKey, dayKey } from "@/lib/bot-budget";

// The decision itself is tested in lib/bot-budget.test.ts; what matters here is
// the shape of the row this service reads and writes, since a key that does not
// round-trip would silently count under the wrong bucket.
test("a counter's key and day round-trip into what the detail sheet reads back", () => {
  const key = budgetKey("team", "team_1", "maps");
  assert.equal(key, "team:team_1:maps");
  assert.equal(key.startsWith("team:team_1:"), true, "budgetToday filters on this prefix");
  assert.deepEqual(key.split(":").slice(2).join(":"), "maps");
  assert.match(dayKey(new Date()), /^\d{4}-\d{2}-\d{2}$/);
});

test("a source with a colon in it still comes back whole", () => {
  const key = budgetKey("bot", "bot_1", "channel:messaging");
  assert.equal(key.split(":").slice(2).join(":"), "channel:messaging");
});
