import assert from "node:assert/strict";
import { test } from "node:test";

import { telegramUrl } from "./telegram-url";

test("the link opens the group, or the chat with the bot", () => {
  assert.equal(telegramUrl({ username: "acme_bot", mainLinked: true, group: { id: "-1001234567" } }), "https://t.me/c/1234567");
  // A basic group (no -100) has no link of its own.
  assert.equal(telegramUrl({ username: "acme_bot", mainLinked: true, group: { id: "-4567" } }), null);
  assert.equal(telegramUrl({ username: "acme_bot", mainLinked: true, group: null }), "https://t.me/acme_bot");
  assert.equal(telegramUrl({ username: "acme_bot", mainLinked: false, group: null }), null);
  assert.equal(telegramUrl({ username: null, mainLinked: true, group: null }), null);
});
