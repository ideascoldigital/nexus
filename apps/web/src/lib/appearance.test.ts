import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import {
  APPEARANCE_BOOT_SCRIPT,
  DARK_THEME_KEY,
  DARK_THEMES,
  LAYOUT_WIDTH_KEY,
  LIGHT_THEME_KEY,
  LIGHT_THEMES,
  THEME_KEY,
  ZOOM_KEY,
  parseZoom,
  resolveTheme,
  stepZoom,
} from "./appearance";

/** Run the inline <head> script against a fake page, as the browser would. */
function boot(stored: Record<string, string>, opts: { prefersDark?: boolean; storageThrows?: boolean } = {}) {
  const dataset: Record<string, string> = {};
  const classes = new Set(["dark"]);
  vm.runInNewContext(APPEARANCE_BOOT_SCRIPT, {
    localStorage: {
      getItem: (k: string) => {
        if (opts.storageThrows) throw new Error("SecurityError");
        return stored[k] ?? null;
      },
    },
    matchMedia: () => ({ matches: opts.prefersDark ?? true }),
    document: { documentElement: { dataset, classList: { remove: (c: string) => classes.delete(c) } } },
  });
  return { layout: dataset.layout, dark: classes.has("dark"), darkTheme: dataset.darkTheme, lightTheme: dataset.lightTheme };
}

test("nothing stored is the designed default: contained and dark", () => {
  assert.deepEqual(boot({}), { layout: undefined, dark: true, darkTheme: undefined, lightTheme: undefined });
});

test("stored preferences are in place before first paint", () => {
  assert.deepEqual(
    boot({ [LAYOUT_WIDTH_KEY]: "full", [ZOOM_KEY]: "1.25", [THEME_KEY]: "light" }),
    // Zoom is not the boot script's: it belongs to the desktop shell.
    { layout: "full", dark: false, darkTheme: undefined, lightTheme: undefined },
  );
});

test("system follows the OS at boot", () => {
  assert.equal(boot({ [THEME_KEY]: "system" }, { prefersDark: false }).dark, false);
  assert.equal(boot({ [THEME_KEY]: "system" }, { prefersDark: true }).dark, true);
});

test("a nonsense stored zoom reads as 100%", () => {
  assert.equal(parseZoom("9"), 1);
  assert.equal(parseZoom("abc"), 1);
  assert.equal(parseZoom("0.1"), 1);
  assert.equal(parseZoom("2.5"), 1);
  assert.equal(parseZoom("1.5"), 1.5);
  assert.equal(parseZoom("0.5"), 0.5);
});

test("storage that refuses to answer does not break the page", () => {
  assert.doesNotThrow(() => boot({}, { storageThrows: true }));
});

test("zoom steps like a browser's, and stops at the ends", () => {
  assert.equal(stepZoom(1, "in"), 1.1);
  assert.equal(stepZoom(1, "out"), 0.9);
  assert.equal(stepZoom(1.05, "in"), 1.1); // off-step values snap onward
  assert.equal(stepZoom(2, "in"), 2);
  assert.equal(stepZoom(0.67, "out"), 0.5);
  assert.equal(stepZoom(0.5, "out"), 0.5);
  assert.equal(stepZoom(1.5, "reset"), 1);
});

test("theme resolution", () => {
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("system", false), "light");
});

test("the appearance bridge is mounted by the root layout, so every view gets ⌘+ / ⌘− / ⌘0", async () => {
  const { readFile } = await import("node:fs/promises");
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /<AppearanceBridge \/>/);
  // Not tied to a view that only some layouts render (the bots view has no status bar).
  const zoomControl = await readFile(new URL("../components/layout/zoom-control.tsx", import.meta.url), "utf8");
  const control = zoomControl.slice(zoomControl.indexOf("export function ZoomControl"));
  assert.doesNotMatch(control, /installAppearanceBridge/);
});

test("the chosen palettes are on <html> before first paint; the default leaves no attribute", () => {
  const b = boot({ [DARK_THEME_KEY]: "midnight", [LIGHT_THEME_KEY]: "paper" });
  assert.equal(b.darkTheme, "midnight");
  assert.equal(b.lightTheme, "paper");
  assert.equal(boot({ [DARK_THEME_KEY]: "nexus" }).darkTheme, undefined);
});

test("every palette has its CSS block, opening with its swatch's colors", () => {
  const css = readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");
  const check = (selector: string, swatch: (typeof DARK_THEMES)[keyof typeof DARK_THEMES]) => {
    const block = css.split(selector + " {")[1]?.split("}")[0];
    assert.ok(block, `missing ${selector}`);
    for (const [name, value] of Object.entries({ ...swatch, primary: swatch.accent })) {
      if (name === "accent") continue;
      assert.match(block!, new RegExp(`--${name}: ${value.replace(/[().]/g, "\\$&")};`), `${selector} --${name}`);
    }
  };
  for (const [id, swatch] of Object.entries(DARK_THEMES)) {
    if (id !== "nexus") check(`html.dark[data-dark-theme="${id}"]`, swatch);
  }
  for (const [id, swatch] of Object.entries(LIGHT_THEMES)) {
    if (id !== "nexus") check(`html:not(.dark)[data-light-theme="${id}"]`, swatch);
  }
});

test("the conversation column follows the page-width setting instead of a fixed size", async () => {
  const { readFile } = await import("node:fs/promises");
  const chat = await readFile(new URL("../components/bots/bot-chat.tsx", import.meta.url), "utf8");
  assert.match(chat, /max-w-chat/);
  assert.doesNotMatch(chat, /max-w-\[960px\]/);
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /:root\[data-layout="full"\] \{[^}]*--chat-max-width: none/);
  assert.match(css, /@utility max-w-chat/);
});
