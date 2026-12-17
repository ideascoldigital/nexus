import assert from "node:assert/strict";
import test from "node:test";

import { breakerTripped, budgetKey, dayKey, decide, parseHours, parsePause, withinHours } from "./bot-budget";

const at = (h: number, m = 0) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d;
};

test("dayKey is the local YYYY-MM-DD, and the key is per scope and source", () => {
  assert.match(dayKey(new Date()), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(budgetKey("team", "team_1", "maps"), "team:team_1:maps");
  assert.equal(budgetKey("bot", "bot_9", "messaging"), "bot:bot_9:messaging");
});

test("hours parse, and a missing window means always", () => {
  assert.deepEqual(parseHours("08:00-12:00"), { fromMin: 480, toMin: 720 });
  assert.deepEqual(parseHours("08:00-19:00 {tz}"), { fromMin: 480, toMin: 1140 });
  assert.equal(parseHours("tarde"), null);
  assert.equal(parseHours("12:00-08:00"), null, "a window that wraps midnight is refused, not guessed");
  assert.equal(withinHours(undefined, at(3)), true);
  assert.equal(withinHours("08:00-12:00", at(9, 30)), true);
  assert.equal(withinHours("08:00-12:00", at(12)), false, "the end is exclusive");
  assert.equal(withinHours("08:00-12:00", at(3)), false);
});

test("pauses parse in seconds or ms", () => {
  assert.deepEqual(parsePause("4-8s"), { minMs: 4000, maxMs: 8000 });
  assert.deepEqual(parsePause("500ms"), { minMs: 500, maxMs: 500 });
  assert.deepEqual(parsePause("5m"), { minMs: 300_000, maxMs: 300_000 });
  assert.deepEqual(parsePause("3-6 min"), { minMs: 180_000, maxMs: 360_000 });
  assert.equal(parsePause("5 minutos"), null);
  assert.equal(parsePause("8-4s"), null);
  assert.equal(parsePause(undefined), null);
});

test("with no limit, everything asked is granted", () => {
  assert.deepEqual(decide({ limits: {}, of: "new_rows_per_day", used: 0, asked: 500 }), { granted: 500 });
});

test("a quota grants what is left and says so", () => {
  const limits = { new_rows_per_day: 60 };
  assert.deepEqual(decide({ limits, of: "new_rows_per_day", used: 0, asked: 20, now: at(10) }), {
    granted: 20,
    remaining: 40,
  });
  const partial = decide({ limits, of: "new_rows_per_day", used: 50, asked: 20, now: at(10) });
  assert.equal(partial.granted, 10);
  assert.equal(partial.refused, "quota");
  assert.match(partial.message!, /Solo quedan 10 de 60/);
  const none = decide({ limits, of: "new_rows_per_day", used: 60, asked: 5, now: at(10) });
  assert.equal(none.granted, 0);
  assert.match(none.message!, /límite de hoy \(60\)/);
});

test("outside the hours nothing is granted, whatever the quota says", () => {
  const d = decide({ limits: { new_rows_per_day: 60, hours: "08:00-12:00" }, of: "new_rows_per_day", used: 0, asked: 1, now: at(21) });
  assert.equal(d.granted, 0);
  assert.equal(d.refused, "hours");
  assert.match(d.message!, /Fuera del horario/);
});

test("the breaker trips only on a full window with no replies", () => {
  const stop = { replies_in_last: 15, equals: 0 };
  const none = (n: number) => Array.from({ length: n }, () => ({ replied: false }));
  assert.equal(breakerTripped(stop, none(14)).tripped, false, "not enough history yet");
  const t = breakerTripped(stop, none(15));
  assert.equal(t.tripped, true);
  assert.match(t.message!, /15 mensajes con 0 respuestas/);
  assert.equal(breakerTripped(stop, [{ replied: true }, ...none(14)]).tripped, false);
  assert.equal(breakerTripped(undefined, none(40)).tripped, false, "no stop_if, no breaker");
  // Only the newest window counts: older replies do not keep it alive.
  assert.equal(breakerTripped(stop, [...none(15), { replied: true }]).tripped, true);
});
