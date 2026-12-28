// Who is looking at which chat, right now: each open Nexus window says which
// bot's chat it shows while it is visible and focused, again every few
// seconds, and says nothing (or null) once it is not. A run that ends in a
// chat someone is looking at needs no call and no WhatsApp message.
//
// In memory, on globalThis: one server, one user, and Next may load this
// module more than once (route bundles), which must still share one map.

/** A window that stopped saying so for this long is no longer looking. */
export const PRESENCE_TTL_MS = 45_000;

type Seen = { botId: string; at: number };
type Store = Map<string, Seen>;

const KEY = "__nexuxChatPresence";
function store(): Store {
  const g = globalThis as unknown as Record<string, Store | undefined>;
  return (g[KEY] ??= new Map());
}

/** Window `viewer` shows `botId`'s chat (null: none, or it is hidden or in the background). */
export function setPresence(viewer: string, botId: string | null, now = Date.now(), s: Store = store()): void {
  if (botId) s.set(viewer, { botId, at: now });
  else s.delete(viewer);
  // Forget windows that went quiet, so the map does not grow.
  for (const [k, v] of s) if (now - v.at > PRESENCE_TTL_MS) s.delete(k);
}

/** Someone is looking at `botId`'s chat. */
export function isWatched(botId: string, now = Date.now(), s: Store = store()): boolean {
  for (const v of s.values()) if (v.botId === botId && now - v.at <= PRESENCE_TTL_MS) return true;
  return false;
}

/** Some focused Nexus window is looking at a chat. */
export function anyWatched(now = Date.now(), s: Store = store()): boolean {
  for (const v of s.values()) if (now - v.at <= PRESENCE_TTL_MS) return true;
  return false;
}
