// How fast a batch of messages is allowed to leave (spec 43). One approval can
// cover a dozen emails, so the pace is what keeps a dozen from going out in a
// dozen seconds: mailboxes read that as a blast, and the cost of being read
// that way is the address.
//
// The team already says the two things the pace needs — `pause_between_actions`
// and the `hours` its channel may write in — so a batch is spread over the hours
// the user already agreed to rather than over a number nobody chose. With no
// team (an ordinary bot's email, spec 31) there is no window: only the fallback.
//
// Pure and client-safe: the API spaces the batch with it, the chat says when
// the last one lands.

import { parseHours, parsePause } from "@/lib/bot-budget";

/** Never less than a minute apart, however the window divides. */
export const PACE_MIN_MS = 60_000;
/** Never more than this, so a batch of two in a four-hour window isn't two hours apart. */
export const PACE_MAX_MS = 30 * 60_000;
/** With no window and no declared pause. */
export const PACE_FALLBACK_MS = 4 * 60_000;

export type PaceOpts = {
  /** How many go out in this batch. */
  count: number;
  /** The channel's `hours`, e.g. "08:00-12:00". */
  hours?: string | null;
  /** The channel's `pause_between_actions`, e.g. "4-8s" or "90s". */
  pause?: string | null;
};

/**
 * Milliseconds between one message and the next. A declared pause wins — it is
 * the team's own measurement. Otherwise the window is divided by the batch, so
 * twelve in four hours land twenty minutes apart and sixty land four.
 */
export function paceMs({ count, hours, pause }: PaceOpts): number {
  const declared = parsePause(pause ?? undefined);
  if (declared) return clamp(declared.maxMs);
  const w = parseHours(hours ?? undefined);
  if (!w || count < 2) return PACE_FALLBACK_MS;
  return clamp((((w.toMin - w.fromMin) * 60_000) / count) | 0);
}

const clamp = (ms: number) => Math.min(PACE_MAX_MS, Math.max(PACE_MIN_MS, ms));

/**
 * When each message of a batch goes out: the first now, the rest one pace apart,
 * and any that fall past the window pushed to the next day's window. The window
 * is the promise the user already made about when their name shows up in
 * someone's inbox, so a batch that does not fit today finishes tomorrow instead
 * of spilling into the night.
 */
export function paceSchedule(opts: PaceOpts & { from?: Date }): Date[] {
  const { count, hours } = opts;
  const step = paceMs(opts);
  const w = parseHours(hours ?? undefined);
  const out: Date[] = [];
  let at = inWindow(opts.from ? new Date(opts.from) : new Date(), w);
  for (let i = 0; i < count; i++) {
    out.push(new Date(at));
    at = inWindow(new Date(at.getTime() + step), w);
  }
  return out;
}

/** `d` itself if the window holds it (or there is none), else the window's next opening. */
function inWindow(d: Date, w: { fromMin: number; toMin: number } | null): Date {
  if (!w) return d;
  const mins = d.getHours() * 60 + d.getMinutes();
  const at = new Date(d);
  if (mins < w.fromMin) {
    at.setHours(Math.floor(w.fromMin / 60), w.fromMin % 60, 0, 0);
    return at;
  }
  if (mins >= w.toMin) {
    at.setDate(at.getDate() + 1);
    at.setHours(Math.floor(w.fromMin / 60), w.fromMin % 60, 0, 0);
    return at;
  }
  return at;
}

/** Whether a batch spills past today's window, for the warning the user reads before approving. */
export function spillsToTomorrow(dates: Date[]): boolean {
  const last = dates[dates.length - 1];
  const first = dates[0];
  return Boolean(last && first && last.toDateString() !== first.toDateString());
}
