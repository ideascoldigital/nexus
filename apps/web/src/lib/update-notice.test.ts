import assert from "node:assert/strict";
import { test } from "node:test";

import { noticeFor } from "./update-notice";

test("the update notice follows the auto-updater: downloading, installed, or failed with Install", () => {
  assert.equal(noticeFor({ phase: "downloading", tag: "v0.5.1" }), "downloading");
  assert.equal(noticeFor({ phase: "installed", tag: "v0.5.1" }), "installed");
  assert.equal(noticeFor({ phase: "error", tag: "v0.5.1", message: "EACCES" }), "failed");
  // An error before the release was even read (offline, GitHub down) has no version to offer.
  assert.equal(noticeFor({ phase: "error", message: "fetch failed" }), null);
  assert.equal(noticeFor({ phase: "idle", current: "0.5.0" }), null);
  assert.equal(noticeFor(null), null);
});
