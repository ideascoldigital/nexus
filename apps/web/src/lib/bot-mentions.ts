// The composer's "@" menu: typing @ lists the workspace's bots and project
// chats, and picking one writes "@Name " into the message. The bot reading it
// knows @Name is a teammate and hands that part to them (spec 31 handoffs).
// Pure and client-safe.

export type MentionTarget = { id: string; name: string; role?: string | null; color?: string | null };

/** The "@…" being typed right before the caret, or null. Names can hold spaces once picked, not while typing. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|\s)@([^\s@]*)$/.exec(before);
  if (!m) return null;
  return { start: before.length - m[2].length - 1, query: m[2].toLowerCase() };
}

/** Bots matching what is typed, best first: name starts with it, then contains it, then any word starts with it. */
export function mentionOptions<T extends MentionTarget>(query: string, bots: T[], limit = 8): T[] {
  const q = query.toLowerCase();
  const rank = (b: T) => {
    const n = b.name.toLowerCase();
    if (!q || n.startsWith(q)) return 0;
    if (n.split(/\s+/).some((w) => w.startsWith(q))) return 1;
    if (n.includes(q)) return 2;
    if (b.role?.toLowerCase().includes(q)) return 3;
    return 4;
  };
  return bots
    .map((b) => ({ b, r: rank(b) }))
    .filter((x) => x.r < 4)
    .sort((a, z) => a.r - z.r || a.b.name.localeCompare(z.b.name))
    .slice(0, limit)
    .map((x) => x.b);
}

/** Replace the "@query" at `start` (up to the caret) with "@Name ", and where the caret lands. */
export function insertMention(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const inserted = `@${name} `;
  const after = text.slice(caret).replace(/^\S*/, "").replace(/^ /, "");
  return { text: text.slice(0, start) + inserted + after, caret: start + inserted.length };
}
