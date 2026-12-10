// Waiting on the user outside the chat (spec 31). A bot that stops to ask
// for something done on its screen or on another device — "approve the
// sign-in on your phone" — sleeps until the user writes back, even when they
// did it long ago and forgot to say so. So after such a reply Nexus watches
// the bot's browser over DevTools (no model, no tokens) and, when its tabs
// move on and settle, wakes it with a system prompt to look and carry on.
//
// The watch ends on its own as soon as anything else happens in the chat (a
// newer run), when the computer stops, when the user takes control of the
// screen (handing it back wakes the bot anyway), or after WATCH_FOR_MS. It is
// in memory only: a Nexus restart simply drops it.

import { prisma } from "@nexux/db";
import { getBotPages, type BotPage } from "@nexux/sandbox";
import { isPageMoved, renderPageMovedPrompt } from "@/lib/bot-prompts";

const POLL_MS = 5_000;
const WATCH_FOR_MS = 15 * 60_000;
/** Automatic wakes in a row without a word from the user: past this it waits for them. */
export const MAX_AUTO_WAKES = 2;

type Watch = { runId: string; stop: () => void };
const g = globalThis as unknown as { nexuxPageWatches?: Map<string, Watch> };
/** One watch per bot, keyed by bot id. */
const watches = (g.nexuxPageWatches ??= new Map<string, Watch>());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A tab's identity for "did it move": origin + path. Query and hash churn on
 * their own (tracking params, SPA anchors) and may hold one-time codes, so
 * they are neither compared nor ever put in a prompt. Non-web tabs don't count.
 */
export function pageKey(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

export function pageKeys(pages: BotPage[]): string[] {
  return [...new Set(pages.map((p) => pageKey(p.url)).filter((k): k is string => k !== null))].sort();
}

function sameKeys(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

/** Where the browser went, or null when its tabs are where they were. */
export function pageMove(
  before: BotPage[],
  now: BotPage[],
): { from: string; to: string; title?: string } | null {
  const was = pageKeys(before);
  const is = pageKeys(now);
  if (sameKeys(was, is)) return null;
  const wasSet = new Set(was);
  const isSet = new Set(is);
  // A tab it didn't have, else the active one (DevTools lists it first).
  const to = now.find((p) => {
    const k = pageKey(p.url);
    return k !== null && !wasSet.has(k);
  }) ?? now.find((p) => pageKey(p.url) !== null);
  const from = before.find((p) => {
    const k = pageKey(p.url);
    return k !== null && !isSet.has(k);
  }) ?? before.find((p) => pageKey(p.url) !== null);
  return {
    from: from ? pageKey(from.url)! : "(no page open)",
    to: to ? pageKey(to.url)! : "(no page open)",
    title: to?.title || undefined,
  };
}

/** How many of the latest runs (newest first) Nexus started this way, in a row. */
export function consecutiveAutoWakes(prompts: string[]): number {
  let n = 0;
  for (const p of prompts) {
    if (!isPageMoved(p)) break;
    n++;
  }
  return n;
}

export function stopPageWatch(botId: string): void {
  watches.get(botId)?.stop();
  watches.delete(botId);
}

/** Still the moment it was armed for: same computer up, and nothing newer in the chat. */
async function stillWaiting(botId: string, sessionId: string, runId: string): Promise<boolean> {
  const [session, latest] = await Promise.all([
    prisma.botSession.findUnique({ where: { id: sessionId }, select: { status: true } }),
    prisma.botRun.findFirst({ where: { botId }, orderBy: { createdAt: "desc" }, select: { id: true } }),
  ]);
  return session?.status === "ready" && latest?.id === runId;
}

/**
 * Arm the watch after `runId`, a reply that asked the user. Returns once it
 * is armed (or not); the watching itself runs in the background.
 */
export async function startPageWatch(opts: {
  botId: string;
  sessionId: string;
  runId: string;
  container: string;
  dockerHost: string | null;
  wake: (prompt: string) => Promise<unknown>;
}): Promise<void> {
  const { botId, sessionId, runId, container, dockerHost } = opts;
  stopPageWatch(botId);
  // The run that just asked is the newest; the ones before it say whether
  // Nexus already woke it for nothing.
  const recent = await prisma.botRun.findMany({
    where: { botId, id: { not: runId } },
    orderBy: { createdAt: "desc" },
    take: MAX_AUTO_WAKES,
    select: { prompt: true },
  });
  const asking = await prisma.botRun.findUnique({ where: { id: runId }, select: { prompt: true } });
  const chain = [asking?.prompt ?? "", ...recent.map((r) => r.prompt)];
  if (consecutiveAutoWakes(chain) >= MAX_AUTO_WAKES) return;

  let baseline: BotPage[];
  try {
    baseline = await getBotPages(container, { host: dockerHost });
  } catch {
    return; // no browser to watch
  }

  let stopped = false;
  const watch: Watch = { runId, stop: () => void (stopped = true) };
  watches.set(botId, watch);
  const until = Date.now() + WATCH_FOR_MS;

  void (async () => {
    // The tabs as last seen away from the baseline: the move counts only once
    // two polls agree, so a redirect chain wakes it once, at its end.
    let pending: string[] | null = null;
    try {
      while (!stopped && Date.now() < until) {
        await sleep(POLL_MS);
        if (stopped || !(await stillWaiting(botId, sessionId, runId))) return;
        let now: BotPage[];
        try {
          now = await getBotPages(container, { host: dockerHost });
        } catch {
          pending = null;
          continue;
        }
        const keys = pageKeys(now);
        if (sameKeys(keys, pageKeys(baseline))) {
          pending = null;
          continue;
        }
        if (!pending || !sameKeys(keys, pending)) {
          pending = keys;
          continue;
        }
        const move = pageMove(baseline, now);
        if (!move || stopped || !(await stillWaiting(botId, sessionId, runId))) return;
        stopped = true;
        await opts.wake(renderPageMovedPrompt(move));
        return;
      }
    } catch (err) {
      console.warn("[bots] page watch failed:", err instanceof Error ? err.message : err);
    } finally {
      if (watches.get(botId) === watch) watches.delete(botId);
    }
  })();
}
