import assert from "node:assert/strict";
import { test } from "node:test";

import { flowAllowed, parseJunit, settingArgs } from "./device-testing";

const U = "A3A75DD3-26C2-454B-8C34-A98051C03BDE";

test("appearance and text size: only values simctl knows", () => {
  assert.deepEqual(settingArgs(U, "appearance", "dark", undefined).args, ["ui", U, "appearance", "dark"]);
  assert.throws(() => settingArgs(U, "appearance", "dark; rm -rf ~", undefined), /light or dark/);
  assert.deepEqual(settingArgs(U, "textSize", "accessibility-large", undefined).args, ["ui", U, "content_size", "accessibility-large"]);
  assert.throws(() => settingArgs(U, "textSize", "huge", undefined), /textSize is one of/);
});

test("location: a latitude and longitude on Earth, or clear", () => {
  assert.deepEqual(settingArgs(U, "location", " 4.711 , -74.072 ", undefined).args, ["location", U, "set", "4.711,-74.072"]);
  assert.deepEqual(settingArgs(U, "location", "clear", undefined).args, ["location", U, "clear"]);
  assert.throws(() => settingArgs(U, "location", "91,0", undefined));
  assert.throws(() => settingArgs(U, "location", "Bogotá", undefined));
});

test("permission: a verb, a known service and the app", () => {
  assert.deepEqual(settingArgs(U, "permission", "grant photos", "com.acme.app").args, ["privacy", U, "grant", "photos", "com.acme.app"]);
  assert.throws(() => settingArgs(U, "permission", "grant photos", undefined), /bundleId/);
  assert.throws(() => settingArgs(U, "permission", "allow photos", "com.acme.app"), /grant\|revoke\|reset/);
  assert.throws(() => settingArgs(U, "permission", "grant keychain", "com.acme.app"), /service is one of/);
});

test("push: JSON with aps, for an app; the payload is handed back to write to a file", () => {
  const r = settingArgs(U, "push", '{"aps":{"alert":"Hola"}}', "com.acme.app");
  assert.deepEqual(r.args, ["push", U, "com.acme.app"]);
  assert.equal(r.payload, '{"aps":{"alert":"Hola"}}');
  assert.throws(() => settingArgs(U, "push", "not json", "com.acme.app"), /as JSON/);
  assert.throws(() => settingArgs(U, "push", '{"alert":"x"}', "com.acme.app"), /aps/);
  assert.throws(() => settingArgs(U, "push", '{"aps":{}}', "bad id!"), /bundleId/);
});

test("an unknown setting is refused", () => {
  assert.throws(() => settingArgs(U, "wallpaper", "x", undefined), /setting is one of/);
});

test("Maestro's JUnit report: one row per flow, the failure's message kept", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="Test Suite" tests="3" failures="1">
    <testcase id="login" name="login" classname="login" time="12.5"/>
    <testcase id="checkout" name="checkout &amp; pay" classname="checkout" time="8">
      <failure message="Element not found: Text matching regex: Pay &quot;now&quot;"></failure>
    </testcase>
    <testcase id="onboarding" name="onboarding" time="3.1"></testcase>
  </testsuite>
</testsuites>`;
  assert.deepEqual(parseJunit(xml), [
    { name: "login", passed: true, seconds: 12.5 },
    { name: "checkout & pay", passed: false, seconds: 8, failure: 'Element not found: Text matching regex: Pay "now"' },
    { name: "onboarding", passed: true, seconds: 3.1 },
  ]);
  assert.deepEqual(parseJunit("garbage"), []);
});

test("a failure without a message attribute keeps its text", () => {
  const xml = `<testcase name="x"><failure>Assertion is false: "Welcome" is visible</failure></testcase>`;
  assert.deepEqual(parseJunit(xml), [{ name: "x", passed: false, seconds: null, failure: 'Assertion is false: "Welcome" is visible' }]);
});

test("a flow runs only from the project's own folders", () => {
  const roots = ["/work/acme/app"];
  assert.equal(flowAllowed("/work/acme/app/.maestro/login.yaml", roots), true);
  assert.equal(flowAllowed("/work/acme/app/.maestro", roots), true);
  assert.equal(flowAllowed("/work/acme/app/../secrets/flow.yaml", roots), false);
  assert.equal(flowAllowed("/work/acme/application/flow.yaml", roots), false);
  assert.equal(flowAllowed("/tmp/flow.yaml", roots), false);
});
