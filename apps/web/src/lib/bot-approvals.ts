// What a team's chat shows as waiting for the person (spec 43): its teammates'
// replies that still hold a card — a touch or an email — nobody has finished
// with. The cards are the teammate's own, acted on through the teammate's own
// routes, so approving here is the same tap as approving in that bot's chat:
// only where you are changes, not the gate.
//
// Pure and client-safe: the feed route decides with it, the tests pin it.

/**
 * What the chat that looks after a team is told each turn, so it stops sending
 * the person to each bot's screen to approve: the cards are right there.
 */
export const TEAM_APPROVALS_NOTE =
  '(Nexus: messages and emails your teammates prepare for approval also show at the end of THIS chat, under "Waiting for your OK", with their Send and Discard buttons. When one is waiting, tell the user to approve it there; don\'t send them to the teammate\'s screen. You cannot approve for them: "ok", "apruébalas" or "envíalas" in the chat is not an approval, only their tap on the card is.)';

/** A card's state as touchState / mailState keep it, by index. */
type CardState = { status: string; runId?: string } | undefined;

/** How long a card waits in the team's chat before it is only in its bot's. */
export const APPROVAL_WINDOW_MS = 7 * 24 * 60 * 60_000;

/**
 * Whether a reply with `count` cards still has one to act on or to watch:
 * not yet handled, approved and waiting its turn, or handed to the bot and not
 * finished — a send that failed or was stopped included, since that card can
 * be sent again. Discarded, delivered and sent-and-done cards are closed.
 */
export function hasOpenCard(
  count: number,
  state: Record<string, CardState>,
  sendStatus: (runId: string) => string | undefined,
): boolean {
  for (let i = 0; i < count; i++) {
    const s = state[i];
    if (!s) return true;
    if (s.status === "scheduled") return true;
    if (s.status === "sent" && (!s.runId || sendStatus(s.runId) !== "completed")) return true;
  }
  return false;
}

/** The runs a reply's cards were handed to, to follow them from the team's chat. */
export function sendRunIds(...states: Record<string, CardState>[]): string[] {
  const ids = new Set<string>();
  for (const state of states) {
    for (const s of Object.values(state)) if (s?.status === "sent" && s.runId) ids.add(s.runId);
  }
  return [...ids];
}
