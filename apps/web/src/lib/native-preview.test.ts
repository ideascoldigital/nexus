import assert from "node:assert/strict";
import { test } from "node:test";

import { panelRect } from "./native-preview";

test("the panel's box reaches the shell in the window's pixels", () => {
  assert.deepEqual(panelRect({ left: 900, top: 80.4, width: 380, height: 600 }, 1), { x: 900, y: 80, width: 380, height: 600 });
  // Zoomed in, the page's pixels are bigger than the window's.
  assert.deepEqual(panelRect({ left: 100, top: 40, width: 200, height: 100 }, 1.5), { x: 150, y: 60, width: 300, height: 150 });
  assert.deepEqual(panelRect({ left: 10, top: 10, width: 20, height: 20 }, Number.NaN), { x: 10, y: 10, width: 20, height: 20 });
});

test("a hidden panel has nowhere to put the window", () => {
  assert.equal(panelRect({ left: 0, top: 0, width: 0, height: 0 }, 1), null);
  assert.equal(panelRect({ left: 0, top: 0, width: 300, height: 0.5 }, 1), null);
});
