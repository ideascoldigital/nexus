import assert from "node:assert/strict";
import { test } from "node:test";

import { insertMention, mentionOptions, mentionQuery } from "./bot-mentions";

const bots = [
  { id: "1", name: "GitOps" },
  { id: "2", name: "Trading Journal" },
  { id: "3", name: "Landing", role: "Project" },
  { id: "4", name: "Ads" },
];

test("mentionQuery finds the @ being typed at the caret", () => {
  assert.deepEqual(mentionQuery("@", 1), { start: 0, query: "" });
  assert.deepEqual(mentionQuery("hola @Gi", 8), { start: 5, query: "gi" });
  assert.equal(mentionQuery("mail@example.com", 16), null, "not mid-word");
  assert.equal(mentionQuery("@GitOps hola", 12), null, "a space ends it");
  assert.deepEqual(mentionQuery("@Gi y más", 3), { start: 0, query: "gi" }, "caret mid-text");
});

test("mentionOptions ranks name prefix, then word prefix, then contains", () => {
  assert.deepEqual(mentionOptions("", bots).map((b) => b.name), ["Ads", "GitOps", "Landing", "Trading Journal"]);
  assert.deepEqual(mentionOptions("jo", bots).map((b) => b.name), ["Trading Journal"]);
  assert.deepEqual(mentionOptions("in", bots).map((b) => b.name), ["Landing", "Trading Journal"]);
  assert.deepEqual(mentionOptions("zzz", bots), []);
});

test("insertMention writes the full name and a space, replacing the partial", () => {
  assert.deepEqual(insertMention("pídele a @Tra", 9, 13, "Trading Journal"), {
    text: "pídele a @Trading Journal ",
    caret: 26,
  });
  assert.deepEqual(insertMention("@Gi que cree", 0, 3, "GitOps"), { text: "@GitOps que cree", caret: 8 });
});
