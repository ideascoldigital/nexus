// Quotas and the breaker (spec 43), the pure part.
//
// Enforced where it cannot be dodged: at the WRITE, not at the read. A bot with
// a browser can look at anything; what it must not do is accumulate. Since a
// team's store is the spreadsheet, a cap on new rows per day is the control
// point, and the incentive to sweep goes with it.
//
// `stop_if` is the one that is not about volume: WhatsApp does not ban a number
// for sending a lot, it bans it for being reported. A number 40 messages deep
// with no reply is burning, and the person should hear about it at 15.

import type { TeamLimits } from "@/lib/bot-teams";

/** The local day a count belongs to: YYYY-MM-DD in the host's timezone. */
export function dayKey(now: Date = new Date()): string {
  const p = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The counter a limit is kept under. One per scope and source, per day. */
export function budgetKey(scope: "team" | "bot", id: string, source: string): string {
  return `${scope}:${id}:${source}`;
}

export type HourWindow = { fromMin: number; toMin: number };

/** "08:00-12:00" (a trailing {tz} is the host's and ignored here). */
export function parseHours(hours: string | undefined): HourWindow | null {
  if (!hours) return null;
  const m = hours.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const fromMin = Number(m[1]) * 60 + Number(m[2]);
  const toMin = Number(m[3]) * 60 + Number(m[4]);
  if (fromMin > 23 * 60 + 59 || toMin > 24 * 60 || fromMin >= toMin) return null;
  return { fromMin, toMin };
}

export function withinHours(hours: string | undefined, now: Date = new Date()): boolean {
  const w = parseHours(hours);
  if (!w) return true;
  const mins = now.getHours() * 60 + now.getMinutes();
  return mins >= w.fromMin && mins < w.toMin;
}

/**
 * "4-8s", "90s", "5m" or "3-6m" → a pause in ms; a bot waits a random time in
 * that range between actions. Minutes are for a channel's messages, where
 * seconds apart is already a burst.
 */
export function parsePause(pause: string | undefined): { minMs: number; maxMs: number } | null {
  if (!pause) return null;
  const m = pause.trim().match(/^(\d+)(?:\s*-\s*(\d+))?\s*(ms|min|s|m)$/);
  if (!m) return null;
  const unit = m[3] === "ms" ? 1 : m[3] === "s" ? 1000 : 60_000;
  const a = Number(m[1]) * unit;
  const b = m[2] ? Number(m[2]) * unit : a;
  return b >= a ? { minMs: a, maxMs: b } : null;
}

export type BudgetAsk = {
  limits: TeamLimits;
  /** Which limit this ask spends. */
  of: "new_rows_per_day" | "per_prospect_per_day" | "searches_per_hour";
  /** How much is already spent in this window. */
  used: number;
  /** How much the bot is asking for. */
  asked: number;
  now?: Date;
};

export type BudgetDecision = {
  /** How much it may take; 0 means it must stop. */
  granted: number;
  /** Why it is less than asked. */
  refused?: "quota" | "hours";
  /** What is left after this, when there is a limit at all. */
  remaining?: number;
  /** A line for the bot, in the user's language. */
  message?: string;
};

/** What a bot may take right now. Nothing here writes: the service records it. */
export function decide({ limits, of, used, asked, now = new Date() }: BudgetAsk): BudgetDecision {
  const want = Math.max(0, Math.trunc(asked));
  if (!withinHours(limits.hours, now)) {
    return { granted: 0, refused: "hours", message: `Fuera del horario de trabajo (${limits.hours}). Lo retomo en la próxima ventana.` };
  }
  const limit = limits[of];
  if (limit === undefined) return { granted: want };
  const left = Math.max(0, limit - Math.max(0, used));
  const granted = Math.min(want, left);
  if (granted < want) {
    return {
      granted,
      refused: "quota",
      remaining: left - granted,
      message:
        granted === 0
          ? `Ya se usó el límite de hoy (${limit}). Sigo mañana, o súbelo tú.`
          : `Solo quedan ${left} de ${limit} para hoy, así que tomo ${granted}.`,
    };
  }
  return { granted, remaining: left - granted };
}

/**
 * The quality breaker. `recent` is the last touches, newest first, each saying
 * whether that prospect answered.
 */
export function breakerTripped(
  stopIf: { replies_in_last: number; equals: number } | undefined,
  recent: readonly { replied: boolean }[],
): { tripped: boolean; message?: string } {
  if (!stopIf) return { tripped: false };
  const window = recent.slice(0, stopIf.replies_in_last);
  if (window.length < stopIf.replies_in_last) return { tripped: false };
  const replies = window.filter((t) => t.replied).length;
  if (replies > stopIf.equals) return { tripped: false };
  return {
    tripped: true,
    message: `Llevo ${window.length} mensajes con ${replies} respuestas. Paro aquí: a este ritmo el número se quema. Mira si el mensaje o la lista están fallando.`,
  };
}
