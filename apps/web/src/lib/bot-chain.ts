// The order a team works in (spec 43, D-130): `chain: [Explorador, Redactor,
// Revisor, Enviador]` in TEAM.md. When one finishes it wakes the next with an
// ordinary handoff (bot-handoffs.ts).
//
// Nexus cannot tell from outside whether a turn left work for the next bot, so
// the bot says so. It is reminded on every message, not only in its
// instructions: a resumed chat follows its history more than those (D-110).
//
// Pure and client-safe.

import { HANDOFF_FENCE } from "@/lib/bot-handoffs";

/** Who comes after `name`, or null when it is last or not in the chain. */
export function nextInChain(chain: string[], name: string): string | null {
  const at = chain.indexOf(name);
  return at < 0 ? null : (chain[at + 1] ?? null);
}

/** The chain with the bots that still exist: a deleted one is skipped, not a dead end. */
export function liveChain(chain: string[] | undefined, names: string[]): string[] {
  const live = (chain ?? []).filter((n) => names.includes(n));
  return live.length > 1 ? live : [];
}

/** The reminder a bot of the chain gets with each message; null for the last one. */
export function chainNote(chain: string[], name: string): string | null {
  const next = nextInChain(chain, name);
  if (!next) return null;
  return [
    `(Nexus: your team works in this order: ${chain.join(" → ")}. ${next} comes after you and only starts when you say so: nobody else tells them. If this turn leaves work ready for ${next}, end your reply with:`,
    "```" + HANDOFF_FENCE,
    JSON.stringify({ to: next, message: "<what is ready and where (rows, link, files), plus what the user asked that still applies: the account to use, who to leave out>" }),
    "```",
    `If nothing is ready, or you are waiting for the user, don't send it. This is not an acknowledgement: it is how ${next} starts.)`,
  ].join("\n");
}

/** The same for the chat that looks after the team. */
export function leadChainNote(chain: string[]): string {
  if (chain.length === 0) {
    return "(Nexus: the team you look after has no work order set. If its bots work one after another, offer once to set it, and set it with nexux_update_team (`chain`) when the user agrees: then each one wakes the next when it finishes.)";
  }
  return `(Nexus: your team works in this order: ${chain.join(" → ")}, and each one wakes the next when it finishes. To start work, message only the first one that has something to do now, with everything the user asked that the rest must respect. Never send "when X finishes, do Y": a bot that finds nothing to do ends right there.)`;
}

/**
 * The hop a handoff travels with. A step forward in the chain does not spend
 * one, or a four-bot team would run out before its end. It stays bounded: a
 * chain only goes forward so far, and anything that goes back spends a hop.
 */
export function handoffHop(hop: number, chain: string[], from: string, to: string): number {
  return nextInChain(chain, from) === to ? Math.max(1, hop - 1) : hop;
}
