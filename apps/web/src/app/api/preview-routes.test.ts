import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { POST as frameable } from "./preview/frameable/route";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const ask = (url: unknown, origin = "http://127.0.0.1:3333") =>
  frameable(
    new Request(`${origin}/api/preview/frameable`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    }),
  );

test("a site that forbids framing is reported, one that allows it too", async () => {
  globalThis.fetch = (async () => new Response("", { headers: { "x-frame-options": "deny" } })) as typeof fetch;
  assert.deepEqual(await (await ask("https://github.com/settings")).json(), { frameable: false });
  globalThis.fetch = (async () => new Response("")) as typeof fetch;
  assert.deepEqual(await (await ask("https://example.com")).json(), { frameable: true });
});

test("a site that cannot be reached is unknown, not refused", async () => {
  globalThis.fetch = (async () => {
    throw new Error("ENOTFOUND");
  }) as typeof fetch;
  assert.deepEqual(await (await ask("https://nope.example")).json(), { frameable: null });
});

test("a Nexus host answers on the address it is served on", async () => {
  globalThis.fetch = (async () => new Response("", { headers: { "x-frame-options": "deny" } })) as typeof fetch;
  const res = await ask("https://github.com", "http://100.64.0.7:3030");
  assert.deepEqual(await res.json(), { frameable: false });
});

test("local addresses are never fetched", async () => {
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched++;
    return new Response("");
  }) as typeof fetch;
  assert.equal((await ask("http://localhost:3000")).status, 400);
  assert.equal((await ask("http://192.168.1.1/admin")).status, 400);
  assert.equal((await ask("file:///etc/passwd")).status, 400);
  assert.equal((await ask(42)).status, 400);
  assert.equal(fetched, 0);
});
