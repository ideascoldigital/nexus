import { strict as assert } from "node:assert";
import { test } from "node:test";

import { externalUrl } from "./external-links";

const PAGE = "http://127.0.0.1:3030/bots/abc";

test("a link a bot wrote opens outside the app", () => {
  // The case this was built for: Markdown in a reply, rendered with
  // target="_blank", which the desktop webview answers with nothing.
  assert.equal(
    externalUrl(
      { href: "https://www.mercadolibre.com.co/p/MCO2067359451", target: "_blank" },
      PAGE,
    ),
    "https://www.mercadolibre.com.co/p/MCO2067359451",
  );
});

test("another origin goes out even without target", () => {
  assert.equal(
    externalUrl({ href: "https://github.com/ideascol/nexux/releases" }, PAGE),
    "https://github.com/ideascol/nexux/releases",
  );
  // A sandbox preview is this host on another port — another origin.
  assert.equal(
    externalUrl({ href: "http://127.0.0.1:5173/" }, PAGE),
    "http://127.0.0.1:5173/",
  );
});

test("the app's own pages stay in the app", () => {
  assert.equal(externalUrl({ href: "/projects" }, PAGE), null);
  assert.equal(externalUrl({ href: "http://127.0.0.1:3030/settings" }, PAGE), null);
  assert.equal(externalUrl({ href: "#top" }, PAGE), null);
});

test("a page of ours sent to a new window still opens outside", () => {
  assert.equal(
    externalUrl({ href: "/api/bots/abc/files/report.pdf", target: "_blank" }, PAGE),
    "http://127.0.0.1:3030/api/bots/abc/files/report.pdf",
  );
});

test("mailto and tel are handed to the OS, other schemes are left alone", () => {
  assert.equal(externalUrl({ href: "mailto:a@b.co" }, PAGE), "mailto:a@b.co");
  assert.equal(externalUrl({ href: "tel:+573001112233" }, PAGE), "tel:+573001112233");
  // The opener's scope would refuse these anyway; the page keeps them.
  assert.equal(externalUrl({ href: "blob:http://127.0.0.1:3030/x", target: "_blank" }, PAGE), null);
  assert.equal(externalUrl({ href: "javascript:alert(1)", target: "_blank" }, PAGE), null);
  assert.equal(externalUrl({ href: "data:text/html,hi", target: "_blank" }, PAGE), null);
});

test("nothing to open is not an error", () => {
  assert.equal(externalUrl({ href: null }, PAGE), null);
  assert.equal(externalUrl({ href: "" }, PAGE), null);
  assert.equal(externalUrl({ href: "ht tp://nope" }, PAGE), null);
});

test("a link opens through Nexus's server first, and the shell only when the server cannot", async () => {
  const { openOutside } = await import("./external-links");
  const shellCalls: string[] = [];
  const shellOk = async (_cmd: string, args?: Record<string, unknown>) => void shellCalls.push(String(args?.url));
  const refused = async () => {
    throw new Error("open_url not allowed on this URL");
  };
  const posted: string[] = [];
  const ok = async (u: string) => (posted.push(u), new Response("{}", { status: 200 }));
  const down = async () => new Response(JSON.stringify({ error: "native app only" }), { status: 404 });

  // The server answers: the shell is not asked (it can resolve without opening anything).
  assert.equal(await openOutside("https://github.com", shellOk, ok), "server");
  assert.deepEqual(posted, ["https://github.com"]);
  assert.equal(shellCalls.length, 0);
  // No shell at all (the webview did not inject it): the server is enough.
  assert.equal(await openOutside("https://github.com", null, ok), "server");
  // The server cannot: the shell takes it.
  assert.equal(await openOutside("https://x.y", shellOk, down), "shell");
  assert.deepEqual(shellCalls, ["https://x.y"]);
  // Both fail: reported, not silent.
  assert.equal(await openOutside("https://x.y", refused, down), "failed");
  assert.equal(await openOutside("https://x.y", null, down), "failed");
  // mailto goes only through the shell.
  assert.equal(await openOutside("mailto:a@b.c", shellOk, ok), "shell");
  assert.equal(await openOutside("mailto:a@b.c", refused, ok), "failed");
  assert.equal(posted.length, 2);
});
