import assert from "node:assert/strict";
import { test } from "node:test";

import { onNativePreviewNavigated, panelPlace, panelRect, probePoints, shellHasPreview, viewportWidth } from "./native-preview";

test("the page's width goes in the same units as the panel's rectangle", () => {
  assert.equal(viewportWidth(1280, 1.25), 1600);
  assert.equal(viewportWidth(1280, 1), 1280);
  assert.equal(viewportWidth(1280, Number.NaN), 1280);
  assert.equal(viewportWidth(1280, 0), 1280);
});

test("the preview's own webview is there on macOS and Linux, not on Windows", () => {
  assert.equal(shellHasPreview("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)"), true);
  assert.equal(shellHasPreview("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)"), true);
  assert.equal(shellHasPreview("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Edg/131.0"), false);
  assert.equal(shellHasPreview("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36"), false);
});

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

test("a menu over the panel covers it; a hidden panel is nowhere", () => {
  const g = globalThis as unknown as { document?: unknown };
  const had = "document" in g;
  const inside = { id: "page" };
  const menu = { id: "menu" };
  let over: unknown = inside;
  let visibility = "visible";
  g.document = {
    get visibilityState() {
      return visibility;
    },
    elementFromPoint: (x: number, y: number) => (x > 250 && y < 30 ? over : inside),
  };
  const el = {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 }),
    contains: (n: unknown) => n === inside,
  } as unknown as HTMLElement;
  try {
    assert.deepEqual(panelPlace(el), { rect: { x: 0, y: 0, width: 300, height: 200 }, covered: false });
    over = menu;
    assert.deepEqual(panelPlace(el), { rect: null, covered: true });
    visibility = "hidden";
    assert.deepEqual(panelPlace(el), { rect: null, covered: false });
  } finally {
    if (!had) delete g.document;
  }
});

test("a small field near an edge falls on a probe", () => {
  const box = { left: 100, top: 50, width: 400, height: 300 };
  const points = probePoints(box);
  // The old five points missed a 200 × 40 field 8 px in from the right edge.
  const field = { left: 500 - 8 - 200, right: 500 - 8, top: 50, bottom: 90 };
  assert.ok(points.some(([x, y]) => x >= field.left && x <= field.right && y >= field.top && y <= field.bottom));
  // Never far apart along an edge, and all inside the box.
  const top = points.filter(([, y]) => y === 56).map(([x]) => x).sort((a, b) => a - b);
  assert.ok(top.every((x, i) => i === 0 || x - top[i - 1]! <= 40));
  assert.ok(points.every(([x, y]) => x > 100 && x < 500 && y > 50 && y < 350));
});
