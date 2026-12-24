// What a bot is about, in a few lines: the card the inbox shows when the
// pointer rests on a row. Pure and client-safe.

/** Roles Nexus writes itself, which say what kind of chat it is and nothing about it. */
const GENERIC_ROLES = new Set(["project", "new project", "new team"]);

/**
 * Its job in its own words: the role, or — for a bot that was only given
 * instructions — how they begin. `null` when neither says anything.
 */
export function botAbout(bot: { role?: string | null; instructions?: string | null }, max = 240): string | null {
  const role = bot.role?.trim();
  if (role && !GENERIC_ROLES.has(role.toLowerCase())) return role;
  const text = (bot.instructions ?? "")
    .split("\n")
    .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
    .filter(Boolean)
    .join(" ");
  if (!text) return null;
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
