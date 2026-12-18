import { strict as assert } from "node:assert";
import { test } from "node:test";

import { fetchHostVersion } from "./host-version";

function fakeFetch(routes: Record<string, unknown>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    if (!(path in routes)) return new Response("", { status: 404 });
    const body = routes[path];
    if (body instanceof Error) throw body;
    return Response.json(body);
  }) as typeof fetch;
}

const BASE = "http://100.76.218.75:3030";

test("a host behind the newest release says so", async () => {
  const v = await fetchHostVersion(
    BASE,
    fakeFetch({ "/api/updates": { current: "0.5.36-4-g6d7f5c5", latest: "0.5.37", newer: true } }),
  );
  assert.deepEqual(v, { reachable: true, current: "0.5.36-4-g6d7f5c5", latest: "0.5.37", behind: true });
});

test("an edge build of the released commit is not behind", async () => {
  const v = await fetchHostVersion(
    BASE,
    fakeFetch({ "/api/updates": { current: "0.5.36-5-gb271128", latest: "0.5.37", newer: true, sameCommit: true } }),
  );
  assert.equal(v.reachable && v.behind, false);
});

test("without GitHub the host still says what it runs", async () => {
  const v = await fetchHostVersion(BASE, fakeFetch({ "/api/version": { version: "0.5.37" } }));
  assert.deepEqual(v, { reachable: true, current: "0.5.37", latest: null, behind: false });
});

test("a host that does not answer is unreachable", async () => {
  const v = await fetchHostVersion(BASE, fakeFetch({ "/api/updates": new Error("ECONNREFUSED") }));
  assert.deepEqual(v, { reachable: false });
});
