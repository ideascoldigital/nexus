import assert from "node:assert/strict";
import test from "node:test";

import { hasScreen, isPlaceKind, placeLabel, placeOptions, providerFor, samePlace, usesSandbox } from "./conversation-places";

const endpoints = [{ id: "ep1", name: "omarchy" }];

test("the menu lists this Mac, a sandbox here, each endpoint, then the clouds", () => {
  const options = placeOptions({ dockerHere: true, endpoints, civo: true, aws: false, terraform: true });
  assert.deepEqual(
    options.map((o) => [o.kind, o.endpointId, o.unavailable]),
    [
      ["host", null, null],
      ["sandbox", null, null],
      ["computer", null, null],
      ["sandbox", "ep1", null],
      ["civo", null, null],
      ["aws", null, "needsKey"],
    ],
  );
  assert.deepEqual(options.filter((o) => o.paid).map((o) => o.kind), ["civo", "aws"]);
});

test("a place that cannot be used says why, rather than disappearing", () => {
  const options = placeOptions({
    dockerHere: false,
    endpoints: [{ id: "ep1", name: "omarchy", lastError: "timed out" }],
    civo: true,
    aws: true,
    terraform: false,
  });
  assert.deepEqual(options.map((o) => o.unavailable), [null, "needsDocker", "needsDocker", "notAnswering", "needsTerraform", "needsTerraform"]);
});

test("an endpoint is named by its machine; a sandbox here is just Sandbox", () => {
  assert.equal(placeLabel({ kind: "sandbox", endpointId: "ep1" }, endpoints), "omarchy");
  assert.equal(placeLabel({ kind: "sandbox", endpointId: null }, endpoints), "Sandbox");
  assert.equal(placeLabel({ kind: "sandbox", endpointId: "gone" }, endpoints), "Sandbox");
  assert.equal(placeLabel({ kind: "host", endpointId: null }, endpoints), "This Mac");
});

test("the endpoint only tells sandbox places apart", () => {
  assert.equal(samePlace({ kind: "sandbox", endpointId: "ep1" }, { kind: "sandbox", endpointId: null }), false);
  assert.equal(samePlace({ kind: "civo", endpointId: "ep1" }, { kind: "civo", endpointId: null }), true);
  assert.equal(samePlace({ kind: "host", endpointId: null }, { kind: "sandbox", endpointId: null }), false);
});

test("every place but this Mac works in a sandbox, launched with its provider", () => {
  assert.equal(usesSandbox("host"), false);
  assert.deepEqual(["sandbox", "civo", "aws"].map(usesSandbox), [true, true, true]);
  assert.equal(providerFor("host"), null);
  assert.equal(providerFor("sandbox"), "local");
  assert.equal(providerFor("aws"), "aws");
  assert.equal(isPlaceKind("cloud"), false);
});

test("With screen is a sandbox on this machine's Docker, with a desktop the user watches", () => {
  assert.equal(providerFor("computer"), "local");
  assert.equal(usesSandbox("computer"), true);
  assert.equal(hasScreen("computer"), true);
  assert.equal(hasScreen("sandbox"), false);
  assert.equal(placeLabel({ kind: "computer", endpointId: null }, endpoints), "With screen");
});
