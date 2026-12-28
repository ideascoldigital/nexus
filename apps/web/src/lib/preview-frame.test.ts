import assert from "node:assert/strict";
import { test } from "node:test";

import { isLocalHost, isPublicAddress, previewAddress, refusesFraming, sameLocalAddress } from "./preview-frame";

test("a bare port or a local host is a dev server over http", () => {
  assert.equal(previewAddress("3000"), "http://localhost:3000");
  assert.equal(previewAddress(":5173/admin"), "http://localhost:5173/admin");
  assert.equal(previewAddress("localhost:3000/x"), "http://localhost:3000/x");
  assert.equal(previewAddress("omarchy:8080"), "http://omarchy:8080");
  assert.equal(previewAddress("192.168.1.20"), "http://192.168.1.20");
  assert.equal(previewAddress("app.test/login"), "http://app.test/login");
  assert.equal(previewAddress("box.tailnet.ts.net:3000"), "http://box.tailnet.ts.net:3000");
  assert.equal(previewAddress("  "), null);
});

test("a site typed bare goes over https, and a typed scheme is kept", () => {
  assert.equal(previewAddress("github.com/settings"), "https://github.com/settings");
  assert.equal(previewAddress("example.com?a=1"), "https://example.com?a=1");
  assert.equal(previewAddress("http://example.com"), "http://example.com");
  assert.equal(previewAddress("HTTPS://example.com"), "HTTPS://example.com");
});

test("only addresses off this machine and network are public", () => {
  assert.equal(isLocalHost("localhost"), true);
  assert.equal(isLocalHost("[::1]"), true);
  assert.equal(isLocalHost("10.0.0.5"), true);
  assert.equal(isLocalHost("printer.local"), true);
  assert.equal(isLocalHost("github.com"), false);
  assert.equal(isPublicAddress("https://github.com/x"), true);
  assert.equal(isPublicAddress("http://localhost:3000"), false);
  assert.equal(isPublicAddress("file:///etc/passwd"), false);
  assert.equal(isPublicAddress("not a url"), false);
});

test("a page that forbids framing is told apart from one that allows it", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  assert.equal(refusesFraming(h({})), false);
  assert.equal(refusesFraming(h({ "x-frame-options": "DENY" })), true);
  assert.equal(refusesFraming(h({ "x-frame-options": "sameorigin" })), true);
  assert.equal(refusesFraming(h({ "content-security-policy": "default-src 'self'; frame-ancestors 'none'" })), true);
  assert.equal(refusesFraming(h({ "content-security-policy": "frame-ancestors 'self' https://github.com" })), true);
  assert.equal(refusesFraming(h({ "content-security-policy": "frame-ancestors *" })), false);
  assert.equal(refusesFraming(h({ "content-security-policy": "frame-ancestors http://localhost:*" })), false);
  assert.equal(refusesFraming(h({ "content-security-policy": "default-src 'self'" })), false);
});

test("the same server on this machine, whichever loopback name", () => {
  assert.equal(sameLocalAddress("http://localhost:3200", "http://127.0.0.1:3200/"), true);
  assert.equal(sameLocalAddress("http://localhost:3200", "http://localhost:3200/some/page"), true);
  assert.equal(sameLocalAddress("http://localhost:3200", "http://localhost:3000"), false);
  assert.equal(sameLocalAddress("http://192.168.0.10:3200", "http://localhost:3200"), false);
  assert.equal(sameLocalAddress("not a url", "http://localhost:3200"), false);
});
