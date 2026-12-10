// bot-page-watch imports @nexux/db, which builds its client at module load and
// throws without DATABASE_URL. Nothing here queries it.
import "@/services/services.test-setup";

import assert from "node:assert/strict";
import { test } from "node:test";

import { consecutiveAutoWakes, MAX_AUTO_WAKES, pageKey, pageKeys, pageMove } from "./bot-page-watch";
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
