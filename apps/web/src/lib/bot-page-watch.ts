// Waiting on the user outside the chat (spec 31). A bot that stops to ask
// for something done on its screen or on another device — "approve the
// sign-in on your phone" — sleeps until the user writes back, even when they
// did it long ago and forgot to say so. So after such a reply Nexus watches
// the bot's browser over DevTools (no model, no tokens) and, when its tabs
// move on and settle, wakes it with a system prompt to look and carry on.
//
// The watch ends on its own as soon as anything else happens in the chat (a
// newer run, which handing the screen back is), when the computer stops, or
// after WATCH_FOR_MS. While the user drives the screen it keeps looking but
// doesn't wake the bot under their hands: the move is kept for the screen to
// offer "give it back" (drivingPageMove), and wakes the bot if they stop
// driving without handing back. In memory only: a Nexus restart drops it.

import { prisma } from "@nexux/db";
import { getBotPages, type BotPage } from "@nexux/sandbox";
import { isPageMoved, renderPageMovedPrompt } from "@/lib/bot-prompts";

const POLL_MS = 5_000;
const WATCH_FOR_MS = 15 * 60_000;
/** Automatic wakes in a row without a word from the user: past this it waits for them. */
export const MAX_AUTO_WAKES = 2;

export type PageMove = { from: string; to: string; title?: string };
type Watch = {
  runId: string;
  stop: () => void;
  /** The user drives the screen until then (heartbeats push it forward). */
  drivingUntil: number;
  /** Where the browser went while they drove: not woken for yet. */
  movedWhileDriving: PageMove | null;
};
/** A driving heartbeat comes every 10 s; three missed ones end the driving. */
const DRIVING_GRACE_MS = 30_000;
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
): PageMove | null {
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

/**
 * What the watch compares against: the tabs when it is armed, except that if
 * the page the bot was last looking at (`seenUrl`) is gone already, that page
 * stands in for the active tab. The approval may land while the bot is still
 * writing its question, before the watch is armed; it still counts as a move.
 */
export function watchBaseline(now: BotPage[], seenUrl: string | null | undefined): BotPage[] {
  const seen = seenUrl ? pageKey(seenUrl) : null;
  if (!seen || pageKeys(now).includes(seen)) return now;
  return [{ url: seenUrl!, title: "" }, ...now.slice(1)];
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

/**
 * The user is driving this bot's screen (a heartbeat). Returns where the
 * browser went since they took over, if it moved — the screen offers to hand
 * the computer back, since that is usually the sign-in going through.
 */
export function drivingPageMove(botId: string): PageMove | null {
  const w = watches.get(botId);
  if (!w) return null;
  w.drivingUntil = Date.now() + DRIVING_GRACE_MS;
  return w.movedWhileDriving;
}

/** Still the moment it was armed for: same computer up, and nothing newer in the chat. */
async function stillWaiting(botId: string, sessionId: string, runId: string): Promise<boolean> {
  const [session, latest] = await Promise.all([
    prisma.botSession.findUnique({ where: { id: sessionId }, select: { status: true } }),
    prisma.botRun.findFirst({ where: { botId }, orderBy: { createdAt: "desc" }, select: { id: true } }),
  ]);
  return session?.status === "ready" && latest?.id === runId;
}

async function promptChain(botId: string, runId: string): Promise<string[]> {
  const [asking, before] = await Promise.all([
    prisma.botRun.findUnique({ where: { id: runId }, select: { prompt: true } }),
    prisma.botRun.findMany({
      where: { botId, id: { not: runId } },
      orderBy: { createdAt: "desc" },
      take: MAX_AUTO_WAKES,
      select: { prompt: true },
    }),
  ]);
  return [asking?.prompt ?? "", ...before.map((r) => r.prompt)];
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
  /** The page its browser tools last left it on, during the asking run. */
  seenUrl?: string | null;
  wake: (prompt: string) => Promise<unknown>;
  /** For tests: the browser, the chat and the clock, instead of Docker and the database. */
  deps?: {
    pages?: () => Promise<BotPage[]>;
    waiting?: () => Promise<boolean>;
    /** The asking run's prompt, then the ones before it, newest first. */
    chain?: () => Promise<string[]>;
    pollMs?: number;
  };
}): Promise<void> {
  const { botId, sessionId, runId, container, dockerHost } = opts;
  const pages = opts.deps?.pages ?? (() => getBotPages(container, { host: dockerHost }));
  const waiting = opts.deps?.waiting ?? (() => stillWaiting(botId, sessionId, runId));
  const pollMs = opts.deps?.pollMs ?? POLL_MS;
  stopPageWatch(botId);
  // The run that just asked is the newest; the ones before it say whether
  // Nexus already woke it for nothing.
  const chain = await (opts.deps?.chain ?? (() => promptChain(botId, runId)))();
  if (consecutiveAutoWakes(chain) >= MAX_AUTO_WAKES) return;

  let baseline: BotPage[];
  try {
    baseline = watchBaseline(await pages(), opts.seenUrl);
  } catch (err) {
    console.warn("[bots] page watch not armed:", err instanceof Error ? err.message : err);
    return;
  }

  let stopped = false;
  const watch: Watch = { runId, stop: () => void (stopped = true), drivingUntil: 0, movedWhileDriving: null };
  watches.set(botId, watch);
  const until = Date.now() + WATCH_FOR_MS;

  void (async () => {
    // The tabs as last seen away from the baseline: the move counts only once
    // two polls agree, so a redirect chain wakes it once, at its end.
    let pending: string[] | null = null;
    try {
      while (!stopped && Date.now() < until) {
        await sleep(pollMs);
        if (stopped || !(await waiting())) return;
        const driving = Date.now() < watch.drivingUntil;
        // They stopped driving without handing back: what moved meanwhile wakes it now.
        if (!driving && watch.movedWhileDriving) {
          stopped = true;
          await opts.wake(renderPageMovedPrompt(watch.movedWhileDriving));
          return;
        }
        let now: BotPage[];
        try {
          now = await pages();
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
        if (!move || stopped || !(await waiting())) return;
        if (driving) {
          // Theirs to finish: kept for the screen's "give it back", from where it was first.
          watch.movedWhileDriving = { ...move, from: watch.movedWhileDriving?.from ?? move.from };
          baseline = now;
          pending = null;
          continue;
        }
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
