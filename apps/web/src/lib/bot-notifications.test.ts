import assert from "node:assert/strict";
import { test } from "node:test";

import { freshNotifications, isInOpenChat, notificationSummary, notificationTitle, type BotNotification } from "./bot-notifications";

test("a reply becomes one short plain line", () => {
  assert.equal(notificationSummary("## Listo\n\n- Subí el **PR** a [GitHub](https://x.y)\n```json\n{\"a\":1}\n```"), "Listo Subí el PR a GitHub");
  assert.equal(notificationSummary(null), "");
  const long = notificationSummary("a".repeat(300), 20);
  assert.equal(long.length, 20);
  assert.ok(long.endsWith("…"));
});

test("the title says what happened", () => {
  assert.equal(notificationTitle({ botName: "GitOps", status: "completed", needsInput: true }), "GitOps needs your help");
  assert.equal(notificationTitle({ botName: "GitOps", status: "error", needsInput: false }), "GitOps ran into a problem");
  assert.equal(notificationTitle({ botName: "GitOps", status: "completed", needsInput: false }), "GitOps finished");
});

test("only runs that are new since the first look are announced", () => {
  const n = (id: string) => ({ id }) as BotNotification;
  const first = freshNotifications([n("a"), n("b")], null);
  assert.deepEqual(first.fresh, []);
  const next = freshNotifications([n("c"), n("a"), n("b")], first.known);
  assert.deepEqual(next.fresh.map((x) => x.id), ["c"]);
  assert.deepEqual(freshNotifications([n("c"), n("a")], next.known).fresh, []);
});

test("only chats you do not have open notify: the open one, or the open conversation of a project", () => {
  const open = { botId: "p", conversationId: "a" };
  assert.equal(isInOpenChat({ botId: "p", conversationId: "a" }, open), true);
  assert.equal(isInOpenChat({ botId: "p", conversationId: "b" }, open), false, "another conversation is another chat");
  assert.equal(isInOpenChat({ botId: "q", conversationId: null }, open), false);
  assert.equal(isInOpenChat({ botId: "q", conversationId: null }, { botId: "q", conversationId: null }), true);
  assert.equal(isInOpenChat({ botId: "q" }, null), false, "no chat open: everything notifies");
});
