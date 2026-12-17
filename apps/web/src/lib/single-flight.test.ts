import assert from "node:assert/strict";
import { test } from "node:test";

import { singleFlight } from "./single-flight";

test("calls that overlap on a key share one piece of work", async () => {
  const inFlight = new Map<string, Promise<number>>();
  let made = 0;
  const open = () =>
    singleFlight(inFlight, "bot-1", async () => {
      await new Promise((r) => setTimeout(r, 5));
      return ++made;
    });
  const results = await Promise.all([open(), open(), open()]);
  assert.deepEqual(results, [1, 1, 1]);
  assert.equal(inFlight.size, 0);
  // Once it settled, the next call does the work again.
  assert.equal(await open(), 2);
});

test("other keys are not held back, and a failure is not remembered", async () => {
  const inFlight = new Map<string, Promise<string>>();
  const [a, b] = await Promise.all([
    singleFlight(inFlight, "a", async () => "a"),
    singleFlight(inFlight, "b", async () => "b"),
  ]);
  assert.deepEqual([a, b], ["a", "b"]);
  await assert.rejects(singleFlight(inFlight, "a", async () => Promise.reject(new Error("docker down"))), /docker down/);
  assert.equal(await singleFlight(inFlight, "a", async () => "up"), "up");
});
