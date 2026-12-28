import assert from "node:assert/strict";
import { test } from "node:test";

import { OPEN_PREVIEW_EVENT, previewRequests, requestPreview, type PreviewClaim } from "./preview-requests";

test("a request goes to the Preview tab the panel picked, or nowhere when no panel takes it", () => {
  const target = new EventTarget();
  const g = globalThis as unknown as { window?: unknown };
  const hadWindow = "window" in g;
  g.window = target;
  try {
    assert.equal(requestPreview("https://example.com/"), false);
    assert.equal(previewRequests.get(), null);

    const on = (e: Event) => (e as CustomEvent<PreviewClaim>).detail.claim("preview-2");
    target.addEventListener(OPEN_PREVIEW_EVENT, on);
    assert.equal(requestPreview("https://example.com/", "work"), true);
    const r = previewRequests.get();
    assert.equal(r?.url, "https://example.com/");
    assert.equal(r?.profile, "work");
    assert.equal(r?.target, "preview-2");
    target.removeEventListener(OPEN_PREVIEW_EVENT, on);
  } finally {
    if (!hadWindow) delete g.window;
  }
});
