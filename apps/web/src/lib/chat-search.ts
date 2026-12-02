/**
 * ⌘K's "search anything" over the chats: which messages mention the words,
 * and the piece of each around the first match.
 */

export type ChatHit = {
  botId: string;
  botName: string;
  runId: string;
  /** Who wrote the matching message. */
  from: "you" | "bot";
  snippet: string;
  at: string;
};

export const CHAT_SEARCH_MIN = 2;
export const CHAT_SEARCH_LIMIT = 20;

/** Markdown and NEEDS_INPUT markers read as noise in a one-line result. */
export function plainText(text: string): string {
  return text
    .replace(/NEEDS_INPUT:\s*/g, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_`#>[\]]/g, "")
    .replace(/\(https?:[^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** ~`width` characters around the first case-insensitive match, or null when there is none. */
export function snippetAround(text: string, query: string, width = 120): string | null {
  const plain = plainText(text);
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const at = plain.toLowerCase().indexOf(q);
  if (at < 0) return null;
  const start = Math.max(0, at - Math.floor((width - q.length) / 2));
  const end = Math.min(plain.length, start + width);
  return `${start > 0 ? "…" : ""}${plain.slice(start, end).trim()}${end < plain.length ? "…" : ""}`;
}

type RunRow = {
  id: string;
  botId: string;
  prompt: string;
  result: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  bot: { name: string };
};

/** One hit per message that matches, newest first (rows arrive newest first). */
export function chatHits(rows: RunRow[], query: string, limit = CHAT_SEARCH_LIMIT): ChatHit[] {
  const hits: ChatHit[] = [];
  for (const r of rows) {
    if (hits.length >= limit) break;
    const fromBot = r.result ? snippetAround(r.result, query) : null;
    if (fromBot) {
      hits.push({
        botId: r.botId,
        botName: r.bot.name,
        runId: r.id,
        from: "bot",
        snippet: fromBot,
        at: (r.finishedAt ?? r.createdAt).toISOString(),
      });
      continue;
    }
    const fromYou = snippetAround(r.prompt, query);
    if (fromYou) {
      hits.push({
        botId: r.botId,
        botName: r.bot.name,
        runId: r.id,
        from: "you",
        snippet: fromYou,
        at: r.createdAt.toISOString(),
      });
    }
  }
  return hits;
}
