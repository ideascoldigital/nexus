import assert from "node:assert/strict";
import { test } from "node:test";

import { hasOpenCard, sendRunIds } from "./bot-approvals";

const statuses: Record<string, string> = { done: "completed", going: "running", broke: "error", stopped: "canceled" };
const sendStatus = (id: string) => statuses[id];

test("a card nobody touched, or one approved and waiting its turn, is open", () => {
  assert.equal(hasOpenCard(2, { 0: { status: "discarded" } }, sendStatus), true);
  assert.equal(hasOpenCard(1, { 0: { status: "scheduled" } }, sendStatus), true);
});

test("a card handed to its bot stays until it went out, and comes back when it failed", () => {
  assert.equal(hasOpenCard(1, { 0: { status: "sent", runId: "going" } }, sendStatus), true);
  assert.equal(hasOpenCard(1, { 0: { status: "sent", runId: "broke" } }, sendStatus), true);
  assert.equal(hasOpenCard(1, { 0: { status: "sent", runId: "stopped" } }, sendStatus), true);
  // Its run is gone from the window: nothing says it went out.
  assert.equal(hasOpenCard(1, { 0: { status: "sent", runId: "unknown" } }, sendStatus), true);
});

test("discarded, delivered and sent-and-done close the reply", () => {
  assert.equal(
    hasOpenCard(
      3,
      { 0: { status: "discarded" }, 1: { status: "delivered" }, 2: { status: "sent", runId: "done" } },
      sendStatus,
    ),
    false,
  );
  assert.equal(hasOpenCard(0, {}, sendStatus), false);
});

test("the send runs of both kinds of card are followed, once each", () => {
  assert.deepEqual(
    sendRunIds({ 0: { status: "sent", runId: "a" }, 1: { status: "discarded" } }, { 0: { status: "sent", runId: "a" }, 1: { status: "sent", runId: "b" } }),
    ["a", "b"],
  );
});
