import assert from "node:assert/strict";
import { test } from "node:test";

import { fitsPlatform, pickPrerelease, type GhRelease } from "./prerelease";

const asset = (name: string) => ({ name, browser_download_url: `https://x/${name}`, size: 1 });
const rel = (tag: string, o: Partial<GhRelease> = {}): GhRelease => ({
  tag_name: tag,
  html_url: `https://gh/${tag}`,
  draft: false,
  prerelease: tag.includes("-"),
  published_at: null,
  assets: [],
  ...o,
});

test("offers the newest pre-release that is ahead of this install and of stable", () => {
  const p = pickPrerelease([rel("v0.5.46"), rel("v0.5.47-rc.1"), rel("v0.5.47-rc.2")], "0.5.46", "darwin", "arm64");
  assert.equal(p?.tag, "v0.5.47-rc.2");
});

test("nothing when the final release of that pre-release is already out", () => {
  assert.equal(pickPrerelease([rel("v0.5.47"), rel("v0.5.47-rc.2")], "0.5.46", "darwin", "arm64"), null);
});

test("nothing when this install already runs it, but the next rc is offered", () => {
  const list = [rel("v0.5.46"), rel("v0.5.47-rc.1")];
  assert.equal(pickPrerelease(list, "0.5.47-rc.1", "darwin", "arm64"), null);
  assert.equal(pickPrerelease([...list, rel("v0.5.47-rc.2")], "0.5.47-rc.1", "darwin", "arm64")?.tag, "v0.5.47-rc.2");
});

test("drafts are never offered", () => {
  assert.equal(pickPrerelease([rel("v0.5.46"), rel("v0.5.47-rc.1", { draft: true })], "0.5.46", "darwin", "arm64"), null);
});

test("installers: this machine's first, updater archives left out", () => {
  const p = pickPrerelease(
    [
      rel("v0.5.47-rc.1", {
        assets: [
          asset("Nexus_0.5.47-rc.1_x64.dmg"),
          asset("Nexus_0.5.47-rc.1_aarch64.dmg"),
          asset("Nexus_aarch64.app.tar.gz"),
          asset("Nexus_0.5.47-rc.1_amd64.AppImage"),
        ],
      }),
    ],
    "0.5.46",
    "darwin",
    "arm64",
  );
  assert.deepEqual(
    p?.assets.map((a) => [a.name, a.recommended]),
    [
      ["Nexus_0.5.47-rc.1_aarch64.dmg", true],
      ["Nexus_0.5.47-rc.1_amd64.AppImage", false],
      ["Nexus_0.5.47-rc.1_x64.dmg", false],
    ],
  );
});

test("fitsPlatform", () => {
  assert.equal(fitsPlatform("Nexus_1_x64.dmg", "darwin", "x64"), true);
  assert.equal(fitsPlatform("Nexus_1_aarch64.dmg", "darwin", "x64"), false);
  assert.equal(fitsPlatform("Nexus_1_x64-setup.exe", "win32", "x64"), true);
  assert.equal(fitsPlatform("Nexus_1_amd64.AppImage", "linux", "x64"), true);
  assert.equal(fitsPlatform("Nexus_1_amd64.deb", "linux", "x64"), false);
});
