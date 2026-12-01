import assert from "node:assert/strict";
import { test } from "node:test";

import { parseConnectBlocks } from "@/lib/bot-connect";
import { splitReply } from "@/lib/bot-routines";

const block = (json: string) => "```connect-app\n" + json + "\n```";

test("a connect-app block becomes a card, and leaves the text", () => {
  const { body, connects } = parseConnectBlocks(
    `I need your database to follow up on sign-ups.\n\n${block('{"app": "mongodb", "reason": "to read the users collection"}')}`,
  );
  assert.equal(body, "I need your database to follow up on sign-ups.");
  assert.deepEqual(connects, [{ app: "mongodb", reason: "to read the users collection" }]);
});

test("unknown apps, bad JSON and repeats are dropped", () => {
  const { body, connects } = parseConnectBlocks(
    [block('{"app": "MongoDB"}'), block('{"app": "mongodb"}'), block('{"app": "oracle"}'), block("not json")].join("\n"),
  );
  assert.equal(body, "");
  assert.deepEqual(connects, [{ app: "mongodb", reason: null }]);
});

test("splitReply carries the connects and hides the block", () => {
  const r = splitReply(`Let me look at it.\n${block('{"app": "postgres"}')}`);
  assert.equal(r.body, "Let me look at it.");
  assert.deepEqual(r.connects, [{ app: "postgres", reason: null }]);
  assert.deepEqual(splitReply("Hello").connects, []);
});
