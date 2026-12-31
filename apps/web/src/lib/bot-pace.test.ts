import assert from "node:assert/strict";
import test from "node:test";

import { PACE_FALLBACK_MS, PACE_MAX_MS, PACE_MIN_MS, paceMs, paceSchedule, spillsToTomorrow } from "./bot-pace";

const at = (h: number, m = 0) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d;
};

test("the window divides by the batch, so the pace comes from hours the user already agreed to", () => {
  // 08:00-12:00 is four hours: twelve emails land twenty minutes apart, sixty four.
  assert.equal(paceMs({ count: 12, hours: "08:00-12:00" }), 20 * 60_000);
  assert.equal(paceMs({ count: 60, hours: "08:00-12:00" }), 4 * 60_000);
});

test("a declared pause wins over the window: it is the team's own measurement", () => {
  assert.equal(paceMs({ count: 12, hours: "08:00-12:00", pause: "90s" }), 90_000);
  assert.equal(paceMs({ count: 12, hours: "08:00-12:00", pause: "60-120s" }), 120_000, "the top of the range spaces them");
});

test("the pace is clamped at both ends", () => {
  assert.equal(paceMs({ count: 12, hours: "08:00-12:00", pause: "4-8s" }), PACE_MIN_MS, "seconds apart is a blast, whatever the file says");
  assert.equal(paceMs({ count: 2, hours: "08:00-12:00" }), PACE_MAX_MS, "two in four hours are not two hours apart");
  assert.equal(paceMs({ count: 1_000_000, hours: "08:00-12:00" }), PACE_MIN_MS);
});

test("with no window there is only the fallback", () => {
  assert.equal(paceMs({ count: 12 }), PACE_FALLBACK_MS);
  assert.equal(paceMs({ count: 12, hours: "tarde" }), PACE_FALLBACK_MS, "an unparseable window is not a window");
  assert.equal(paceMs({ count: 1, hours: "08:00-12:00" }), PACE_FALLBACK_MS, "one alone has nothing to be spaced from");
});

test("the first goes out now and the rest one pace apart", () => {
  const dates = paceSchedule({ count: 3, hours: "08:00-12:00", from: at(8) });
  assert.equal(dates.length, 3);
  assert.equal(dates[0]!.getTime(), at(8).getTime(), "the first one does not wait");
  assert.equal(dates[1]!.getTime() - dates[0]!.getTime(), PACE_MAX_MS, "three in four hours hit the cap");
  assert.equal(dates[2]!.getTime() - dates[1]!.getTime(), PACE_MAX_MS);
  assert.equal(spillsToTomorrow(dates), false);
});

test("what does not fit in today's window finishes in tomorrow's, not at night", () => {
  // Approved at 11:50 with ten minutes of window left: pace is 30 min (capped).
  const dates = paceSchedule({ count: 3, hours: "08:00-12:00", from: at(11, 50) });
  assert.equal(dates[0]!.getHours(), 11, "the first still goes out now");
  assert.equal(dates[1]!.getHours(), 8, "the second waits for the window to open");
  // Tomorrow as a date, not today's day plus one: on the 31st that is 32.
  const tomorrow = at(11, 50);
  tomorrow.setDate(tomorrow.getDate() + 1);
  assert.equal(dates[1]!.getDate(), tomorrow.getDate());
  assert.equal(dates[2]!.getTime() - dates[1]!.getTime(), 30 * 60_000);
  assert.equal(spillsToTomorrow(dates), true, "the user is told before approving");
});

test("approved before the window opens, the batch waits for it", () => {
  const dates = paceSchedule({ count: 2, hours: "08:00-12:00", from: at(6, 30) });
  assert.equal(dates[0]!.getHours(), 8);
  assert.equal(dates[0]!.getMinutes(), 0);
  assert.equal(dates[0]!.getDate(), at(6, 30).getDate(), "today's window, not tomorrow's");
});

test("with no window nothing is pushed: a plain bot's emails just space out", () => {
  const dates = paceSchedule({ count: 2, from: at(23, 59) });
  assert.equal(dates[1]!.getTime() - dates[0]!.getTime(), PACE_FALLBACK_MS);
  assert.equal(spillsToTomorrow(dates), true, "crossing midnight is still a different day");
});
