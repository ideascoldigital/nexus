// bot-page-watch imports @nexux/db, which builds its client at module load and
// throws without DATABASE_URL. Nothing here queries it.
import "@/services/services.test-setup";

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  consecutiveAutoWakes,
  drivingPageMove,
  MAX_AUTO_WAKES,
  pageKey,
  pageKeys,
  pageMove,
  startPageWatch,
  stopPageWatch,
  watchBaseline,
} from "./bot-page-watch";
import { isPageMoved, isSystemPrompt, renderPageMovedPrompt } from "./bot-prompts";
import { promptLabel } from "./bot-routines";
import { botPreview } from "./bot-view";

const page = (url: string, title = "") => ({ url, title });
const challenge = "https://accounts.google.com/v3/signin/challenge/dp?TL=abc&checkConnection=youtube#x";

test("a tab is its origin and path: query, hash and non-web tabs don't count", () => {
  assert.equal(pageKey(challenge), "https://accounts.google.com/v3/signin/challenge/dp");
  assert.equal(pageKey("https://docs.google.com/spreadsheets/d/1/edit/"), "https://docs.google.com/spreadsheets/d/1/edit");
  assert.equal(pageKey("about:blank"), null);
  assert.equal(pageKey("chrome://newtab/"), null);
  assert.equal(pageKey("not a url"), null);
  assert.deepEqual(pageKeys([page(challenge), page("about:blank"), page(challenge.replace("abc", "zzz"))]), [
    "https://accounts.google.com/v3/signin/challenge/dp",
  ]);
});

test("the browser moved: the challenge page gave way to where it continues", () => {
  const before = [page(challenge, "Sign in"), page("https://web.whatsapp.com/")];
  assert.equal(pageMove(before, [page(challenge.replace("abc", "def")), page("https://web.whatsapp.com/#chat")]), null);
  assert.equal(pageMove(before, [page("https://web.whatsapp.com/"), page(challenge)]), null);
  const moved = pageMove(before, [
    page("https://docs.google.com/spreadsheets/d/1/edit?gid=0", "Colegios"),
    page("https://web.whatsapp.com/"),
  ]);
  assert.deepEqual(moved, {
    from: "https://accounts.google.com/v3/signin/challenge/dp",
    to: "https://docs.google.com/spreadsheets/d/1/edit",
    title: "Colegios",
  });
  // A popup that closes on its own counts too, landing on the active tab.
  const closed = pageMove(
    [page("https://accounts.google.com/o/oauth2/auth"), page("https://app.example.com/login")],
    [page("https://app.example.com/login")],
  );
  assert.deepEqual(closed, { from: "https://accounts.google.com/o/oauth2/auth", to: "https://app.example.com/login", title: undefined });
});

test("it gives up after waking the bot for nothing MAX_AUTO_WAKES times in a row", () => {
  const woke = renderPageMovedPrompt({ from: "https://a.com/x", to: "https://a.com/y" });
  assert.equal(consecutiveAutoWakes(["hola", woke]), 0);
  assert.equal(consecutiveAutoWakes([woke, "hola", woke]), 1);
  assert.equal(consecutiveAutoWakes(Array(MAX_AUTO_WAKES).fill(woke)), MAX_AUTO_WAKES);
});

test("the wake prompt is a system prompt, never shows a query, and reads as a status", () => {
  const p = renderPageMovedPrompt({ from: pageKey(challenge)!, to: "https://myaccount.google.com", title: "Cuenta" });
  assert.ok(isPageMoved(p) && isSystemPrompt(p));
  assert.doesNotMatch(p, /TL=abc/);
  assert.match(p, /- now: https:\/\/myaccount\.google\.com \(Cuenta\)/);
  assert.match(p, /not an answer from them/);
  assert.equal(promptLabel(p), "Checking its screen after the page moved on");
  assert.equal(botPreview({ prompt: p, status: "queued", result: null, error: null, needsInput: false }), "Checking its screen…");
});

test("approved before the watch is armed: the page the bot last saw stands in for the active tab", () => {
  const inbox = page("https://mail.google.com/mail/u/0/#inbox", "Inbox");
  const other = page("https://web.whatsapp.com/");
  // Still there (or nothing seen): the tabs as they are.
  assert.deepEqual(watchBaseline([page(challenge), other], challenge.replace("abc", "zzz")), [page(challenge), other]);
  assert.deepEqual(watchBaseline([inbox], null), [inbox]);
  assert.deepEqual(watchBaseline([], "chrome://newtab/"), []);
  // Gone already: it moved, from there.
  const base = watchBaseline([inbox, other], challenge);
  assert.deepEqual(pageMove(base, [inbox, other]), {
    from: "https://accounts.google.com/v3/signin/challenge/dp",
    to: "https://mail.google.com/mail/u/0",
    title: "Inbox",
  });
});

/** A watch over a fake browser: `browser.tabs` is what it shows now. */
async function watchFake(botId: string, opts: { tabs?: { url: string; title: string }[]; seenUrl?: string } = {}) {
  const browser = { tabs: opts.tabs ?? [page(challenge, "Sign in")] };
  const woke: string[] = [];
  await startPageWatch({
    botId,
    sessionId: "s",
    runId: "r",
    container: "c",
    dockerHost: null,
    seenUrl: opts.seenUrl,
    wake: async (p) => void woke.push(p),
    deps: { pages: async () => browser.tabs, waiting: async () => true, chain: async () => ["asked"], pollMs: 5 },
  });
  return { browser, woke };
}
const settle = () => new Promise((r) => setTimeout(r, 60));
/** Until the watch has woken the bot n times (a loaded machine polls late), at most 2 s. */
async function woken(woke: string[], n: number) {
  for (let t = 0; t < 200 && woke.length < n; t++) await new Promise((r) => setTimeout(r, 10));
}

test("no one driving: the page moving on wakes the bot once, saying where it went", async () => {
  const { browser, woke } = await watchFake("b1");
  await settle();
  assert.equal(woke.length, 0);
  browser.tabs = [page("https://myaccount.google.com/", "Cuenta")];
  await woken(woke, 1);
  assert.equal(woke.length, 1);
  assert.match(woke[0]!, /- now: https:\/\/myaccount\.google\.com \(Cuenta\)/);
  assert.match(woke[0]!, /start your reply with one short sentence/);
  stopPageWatch("b1");
});

test("approved while the bot was still writing its question: it wakes all the same", async () => {
  const { woke } = await watchFake("b4", { tabs: [page("https://mail.google.com/mail/u/0/#inbox", "Inbox")], seenUrl: challenge });
  await woken(woke, 1);
  assert.equal(woke.length, 1);
  assert.match(woke[0]!, /- now: https:\/\/mail\.google\.com\/mail\/u\/0 \(Inbox\)/);
  stopPageWatch("b4");
});

test("while the user drives it doesn't wake the bot, and tells the screen where the page went", async () => {
  const { browser, woke } = await watchFake("b2");
  assert.equal(drivingPageMove("b2"), null);
  browser.tabs = [page("https://myaccount.google.com/")];
  await settle();
  for (let t = 0; t < 200 && !drivingPageMove("b2"); t++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(woke.length, 0);
  assert.deepEqual(drivingPageMove("b2"), {
    from: "https://accounts.google.com/v3/signin/challenge/dp",
    to: "https://myaccount.google.com",
    title: undefined,
  });
  stopPageWatch("b2");
  assert.equal(drivingPageMove("b2"), null);
});

test("they stop driving without handing back: what moved meanwhile wakes the bot", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { browser, woke } = await watchFake("b3");
  drivingPageMove("b3");
  browser.tabs = [page("https://myaccount.google.com/")];
  await settle();
  assert.equal(woke.length, 0);
  t.mock.timers.tick(31_000); // past the driving grace, no heartbeat since
  await woken(woke, 1);
  assert.equal(woke.length, 1);
  stopPageWatch("b3");
});
