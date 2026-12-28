// A link that opens where a chat's Telegram notices go (components/bots/telegram-place).

export type UrlInput = { username: string | null; mainLinked: boolean; group: { id: string } | null };

/**
 * A supergroup by its id (t.me/c/…, which opens for its members), the chat with
 * the bot otherwise. A basic group has no link of its own. Pure.
 */
export function telegramUrl(d: UrlInput): string | null {
  if (d.group) return /^-100\d+$/.test(d.group.id) ? `https://t.me/c/${d.group.id.slice(4)}` : null;
  return d.mainLinked && d.username ? `https://t.me/${d.username}` : null;
}
