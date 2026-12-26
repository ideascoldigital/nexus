import assert from "node:assert/strict";
import { test } from "node:test";

import { digitOf, isMacLike, modifierGlyph, modifierOf, shortcutNumbers, visibleBotIds } from "./bot-shortcuts";

const bot = (id: string, teamId: string | null = null) => ({ id, teamId });
const key = (code: string, k = "", extra: { shiftKey?: boolean; altKey?: boolean } = {}) => ({ code, key: k, shiftKey: false, altKey: false, ...extra });

test("one group: the rows in the order shown; the numbers stop at nine", () => {
  const bots = Array.from({ length: 12 }, (_, i) => bot(`b${i + 1}`));
  const ids = visibleBotIds(bots, new Map(), [], []);
  assert.equal(ids.length, 12);
  const nums = shortcutNumbers(ids);
  assert.equal(nums.get("b1"), 1);
  assert.equal(nums.get("b9"), 9);
  assert.equal(nums.has("b10"), false);
});

test("with teams: loose bots first, teams in the viewer's order, folded teams skipped", () => {
  const bots = [bot("a", "t1"), bot("b"), bot("c", "t2"), bot("d", "t1")];
  const names = new Map([["t1", "One"], ["t2", "Two"]]);
  assert.deepEqual(visibleBotIds(bots, names, [], []), ["b", "a", "d", "c"]);
  assert.deepEqual(visibleBotIds(bots, names, ["t2", "t1"], []), ["b", "c", "a", "d"]);
  assert.deepEqual(visibleBotIds(bots, names, [], ["t1"]), ["b", "c"]);
});

test("a digit is read from the physical key, and Shift or Alt cancel it", () => {
  assert.equal(digitOf(key("Digit3", "3")), 3);
  assert.equal(digitOf(key("Numpad9", "9")), 9);
  assert.equal(digitOf(key("Digit3", "#", { shiftKey: true })), null);
  assert.equal(digitOf(key("Digit3", "£", { altKey: true })), null);
  assert.equal(digitOf(key("Digit0", "0")), null);
  assert.equal(digitOf(key("KeyK", "k")), null);
  // A layout where the digit row needs Shift for the digit (AZERTY): the code still says Digit1.
  assert.equal(digitOf(key("Digit1", "&")), 1);
});

test("⌘ on a Mac, Ctrl elsewhere", () => {
  assert.equal(isMacLike("MacIntel"), true);
  assert.equal(isMacLike("Win32"), false);
  assert.equal(isMacLike("Linux x86_64"), false);
  assert.equal(modifierOf(true), "Meta");
  assert.equal(modifierOf(false), "Control");
  assert.equal(modifierGlyph(true), "⌘");
  assert.equal(modifierGlyph(false), "Ctrl");
});
