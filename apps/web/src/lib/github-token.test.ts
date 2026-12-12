import assert from "node:assert/strict";
import { test } from "node:test";

import { githubFetch } from "./github-token";

/** A fetch that answers by whether the call carried a token, and records each call. */
function fakeFetch(anonymous: number, withToken = 200) {
  const calls: (string | undefined)[] = [];
  const fn = (async (_url: string, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    calls.push(auth);
    return new Response("{}", { status: auth ? withToken : anonymous });
  }) as typeof fetch;
  return { fn, calls };
}

test("the public repo answers anonymously: a saved token is never sent or even looked up", async () => {
  const f = fakeFetch(200);
  let looked = false;
  const res = await githubFetch("https://api.github.com/x", { headers: { Accept: "a" } }, {
    token: async () => {
      looked = true;
      return "dead";
    },
    fetch: f.fn,
  });
  assert.equal(res.status, 200);
  assert.deepEqual(f.calls, [undefined]);
  assert.equal(looked, false);
});

test("a token is tried only when it can help: private repo (404) or the anonymous limit (403/429)", async () => {
  for (const status of [404, 403, 429]) {
    const f = fakeFetch(status);
    const res = await githubFetch("u", {}, { token: async () => "good", fetch: f.fn });
    assert.equal(res.status, 200);
    assert.deepEqual(f.calls, [undefined, "Bearer good"]);
  }
  const down = fakeFetch(500);
  assert.equal((await githubFetch("u", {}, { token: async () => "good", fetch: down.fn })).status, 500);
  assert.equal(down.calls.length, 1);
});

test("no token, or a dead one, leaves the anonymous answer", async () => {
  const none = fakeFetch(404);
  assert.equal((await githubFetch("u", {}, { token: async () => null, fetch: none.fn })).status, 404);
  assert.deepEqual(none.calls, [undefined]);
  const dead = fakeFetch(403, 401);
  assert.equal((await githubFetch("u", {}, { token: async () => "dead", fetch: dead.fn })).status, 403);
});
