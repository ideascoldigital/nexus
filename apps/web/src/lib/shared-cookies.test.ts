import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import type { BotCookie } from "@nexux/sandbox";

// getConfig() reads NEXUX_DATA_DIR on each call, so pointing it here is enough.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-cookies-"));
process.env.NEXUX_DATA_DIR = dataDir;

import { applyChanges, cookieKey, diffCookies, isShareable, loadSharedStore, snapshotOf, toCookieParam, type SharedStore } from "./shared-cookies";

const future = Math.floor(Date.now() / 1000) + 3600;
const ck = (name: string, value: string, extra: Partial<BotCookie> = {}): BotCookie => ({
  name,
  value,
  domain: ".example.com",
  path: "/",
  expires: future,
  secure: true,
  httpOnly: true,
  session: false,
  size: name.length + value.length,
  ...extra,
});

test("only what changed in that browser counts", () => {
  const before = snapshotOf([ck("SID", "old"), ck("NID", "x")]);
  const { upserts, removed } = diffCookies(before, [ck("SID", "new"), ck("NID", "x"), ck("HSID", "h")]);
  assert.deepEqual(upserts.map((c) => `${c.name}=${c.value}`), ["SID=new", "HSID=h"]);
  assert.deepEqual(removed, []);
  assert.deepEqual(diffCookies(before, [ck("NID", "x")]).removed, [cookieKey(ck("SID", ""))]);
});

test("a stale browser does not overwrite a fresh login made elsewhere", () => {
  const store: SharedStore = { cookies: { [cookieKey(ck("SID", ""))]: ck("SID", "fresh-from-maya") } };
  // Gastos still holds an old SID it had all along: unchanged in *its* browser, so no change.
  const gastosBefore = snapshotOf([ck("SID", "stale")]);
  const { set, changed } = applyChanges(store, diffCookies(gastosBefore, [ck("SID", "stale")]));
  assert.equal(changed, false);
  assert.equal(set.length, 0);
  assert.equal(store.cookies[cookieKey(ck("SID", ""))]?.value, "fresh-from-maya");
});

test("sign-ins travel; a removal in one browser never signs the others out", () => {
  const store: SharedStore = { cookies: {} };
  let r = applyChanges(store, { upserts: [ck("SID", "v1")], removed: [] });
  assert.equal(r.changed, true);
  assert.equal(r.set[0]?.value, "v1");
  // Google dropped the session in one bot's browser: the store keeps it.
  r = applyChanges(store, { upserts: [], removed: [cookieKey(ck("SID", ""))] });
  assert.equal(r.changed, false);
  assert.equal(store.cookies[cookieKey(ck("SID", ""))]?.value, "v1");
  // Expired cookies are still pruned.
  store.cookies.old = ck("OLD", "x", { expires: 100 });
  applyChanges(store, { upserts: [], removed: [] });
  assert.equal("old" in store.cookies, false);
});

test("host-only cookies (__Host-) are set by URL, domain cookies by domain", () => {
  const host = toCookieParam(ck("__Host-sid", "v", { domain: "app.example.com" }));
  assert.equal(host.url, "https://app.example.com/");
  assert.equal("domain" in host, false);
  const dom = toCookieParam(ck("SID", "v"));
  assert.equal(dom.domain, ".example.com");
  assert.equal("url" in dom, false);
});

test("DevTools params keep what setCookies accepts and drop read-only fields", () => {
  const p = toCookieParam(ck("SID", "v", { sameSite: "Lax", priority: "High", sourceScheme: "Secure", sourcePort: 443 }));
  assert.deepEqual(Object.keys(p).sort(), ["domain", "expires", "httpOnly", "name", "path", "priority", "sameSite", "secure", "sourcePort", "sourceScheme", "value"]);
  // (a domain cookie: host-only ones carry url instead of domain)
  assert.equal("size" in p, false);
  assert.equal("expires" in toCookieParam(ck("S", "v", { session: true, expires: -1 })), false);
});

test("Google refuses copied sessions: its cookies never travel, nor stay in the store", () => {
  for (const d of [".google.com", "accounts.google.com", ".google.com.co", "mail.google.com", ".youtube.com", "lh3.googleusercontent.com"]) {
    assert.equal(isShareable({ domain: d }), false, d);
  }
  for (const d of [".acme.example", "app.canva.com", ".facebook.com", "notgoogle.com", "google-analytics.example"]) {
    assert.equal(isShareable({ domain: d }), true, d);
  }
  const g = ck("SID", "v", { domain: ".google.com" });
  assert.deepEqual(diffCookies({}, [g, ck("s", "x")]).upserts.map((c) => c.domain), [".example.com"]);
  const store: SharedStore = { cookies: { [cookieKey(g)]: g } };
  applyChanges(store, { upserts: [], removed: [] });
  assert.deepEqual(store.cookies, {});
});

// The rename is a one-way door for sign-ins: adopt the old name or every bot
// is signed out of every shared site the next time the store is read.
test("a store saved under the old name is adopted, not abandoned", () => {
  const saved: SharedStore = { cookies: { [cookieKey(ck("SID", "signed-in"))]: ck("SID", "signed-in") } };
  fs.writeFileSync(path.join(dataDir, "team-cookies.json"), JSON.stringify(saved));
  fs.mkdirSync(path.join(dataDir, "team-cookies-snapshots"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "team-cookies-snapshots", "bot_1.json"), "{}");

  assert.deepEqual(loadSharedStore(), saved, "the sign-ins survive the rename");
  assert.equal(fs.existsSync(path.join(dataDir, "shared-cookies.json")), true);
  assert.equal(fs.existsSync(path.join(dataDir, "team-cookies.json")), false, "moved, not copied");
  assert.equal(fs.existsSync(path.join(dataDir, "shared-cookies-snapshots", "bot_1.json")), true);
});

// The one that would cost a phone number rather than a login.
test("a browser channel's session never travels to another bot", () => {
  for (const d of ["web.whatsapp.com", ".whatsapp.com", "mmg.whatsapp.net", "web.telegram.org", ".telegram.org", "t.me"]) {
    assert.equal(isShareable({ domain: d }), false, d);
  }
  // Not a blanket block on anything that looks similar.
  for (const d of ["whatsapp.example.com", "notwhatsapp.com", "telegram.wiki"]) {
    assert.equal(isShareable({ domain: d }), true, d);
  }
  const wa = ck("wa_session", "linked", { domain: ".whatsapp.com" });
  assert.deepEqual(diffCookies({}, [wa, ck("s", "x")]).upserts.map((c) => c.domain), [".example.com"]);
  const store: SharedStore = { cookies: { [cookieKey(wa)]: wa } };
  applyChanges(store, { upserts: [], removed: [] });
  assert.deepEqual(store.cookies, {}, "one that slipped in earlier is dropped");
});
