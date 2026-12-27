import assert from "node:assert/strict";
import { test } from "node:test";

import { onNativePreviewNavigated, panelRect } from "./native-preview";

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

test("each Preview tab hears only where its own window went", () => {
  const w = globalThis as unknown as { window?: unknown; __nexuxPreviewAt?: (url: string, instance?: string) => void };
  const hadWindow = "window" in w;
  w.window = w;
  try {
    const a: string[] = [];
    const b: string[] = [];
    const offA = onNativePreviewNavigated("tab-a", (u) => a.push(u));
    const offB = onNativePreviewNavigated("tab-b", (u) => b.push(u));
    w.__nexuxPreviewAt!("https://a.example/", "tab-a");
    w.__nexuxPreviewAt!("https://b.example/", "tab-b");
    w.__nexuxPreviewAt!("https://nobody.example/", "tab-c");
    // An older shell names no instance: the tab that listened last takes it.
    w.__nexuxPreviewAt!("https://old.example/");
    assert.deepEqual(a, ["https://a.example/"]);
    assert.deepEqual(b, ["https://b.example/", "https://old.example/"]);
    offB();
    w.__nexuxPreviewAt!("https://old2.example/");
    assert.deepEqual(a, ["https://a.example/", "https://old2.example/"]);
    offA();
  } finally {
    delete w.__nexuxPreviewAt;
    if (!hadWindow) delete w.window;
  }
});
