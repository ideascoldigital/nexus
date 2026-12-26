// ⌘1–⌘9 (Ctrl+1–9 off macOS): jump to the bot in that place of the inbox.
// Holding the modifier for a moment shows each of the first nine rows' number,
// so nobody has to learn the order by heart. The order is the one on screen —
// teams in the viewer's order, folded teams and deactivated bots left out —
// because a number that points at something you cannot see is no shortcut.
//
// Pure and client-safe; the key handling lives in hooks/use-bot-shortcuts.ts.

import { groupBots, orderTeams, type HasSet } from "@/lib/bot-groups";

export const MAX_SHORTCUTS = 9;

/** The ids of the rows on screen, top to bottom. */
export function visibleBotIds<T extends HasSet & { id: string }>(
  active: readonly T[],
  teamNames: ReadonlyMap<string, string>,
  teamOrder: readonly string[],
  closedTeams: readonly string[],
): string[] {
  const grouped = groupBots(active, teamNames);
  if (!grouped.grouped) return grouped.bots.map((b) => b.id);
  return orderTeams(grouped.sections, teamOrder)
    .filter((s) => !(s.teamId && closedTeams.includes(s.teamId)))
    .flatMap((s) => s.bots.map((b) => b.id));
}

/** bot id → its number (1–9), for the first nine rows. */
export function shortcutNumbers(ids: readonly string[]): Map<string, number> {
  return new Map(ids.slice(0, MAX_SHORTCUTS).map((id, i) => [id, i + 1] as const));
}

/** The digit 1–9 a key press asks for with the modifier alone, or null. Reads the physical key, so Shift or a keyboard layout cannot turn it into another symbol. */
export function digitOf(e: Pick<KeyboardEvent, "code" | "key" | "shiftKey" | "altKey">): number | null {
  if (e.shiftKey || e.altKey) return null;
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code) ?? /^([1-9])$/.exec(e.key);
  return m ? Number(m[1]) : null;
}

/** The modifier that opens shortcuts here: ⌘ on a Mac, Ctrl elsewhere. */
export const modifierOf = (mac: boolean) => (mac ? "Meta" : "Control");

export function modifierGlyph(mac: boolean): string {
  return mac ? "⌘" : "Ctrl";
}

export function isMacLike(platform: string): boolean {
  return /Mac|iPhone|iPad/i.test(platform);
}
