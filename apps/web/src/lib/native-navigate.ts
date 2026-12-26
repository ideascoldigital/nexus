import type { BotLink } from "@/lib/bot-handoffs";

/**
 * What the shell's "open this page" (the menu bar panel, a clicked system
 * notification) means for the window as it is. A path of the app only; and on
 * the bots screen itself a chat link is shown in place (that screen reads its
 * link once, when it opens, so a router push would leave it where it was).
 * Pure, for tests.
 */
export type Navigation = { kind: "ignore" } | { kind: "push"; path: string } | { kind: "chat"; link: BotLink; path: string };

export function navigationFor(path: unknown, origin: string, currentPathname: string): Navigation {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return { kind: "ignore" };
  const url = new URL(path, origin);
  const botId = url.searchParams.get("bot");
  if (url.pathname === "/bots" && botId && currentPathname === "/bots") {
    return { kind: "chat", link: { botId, conversationId: url.searchParams.get("conversation") }, path };
  }
  return { kind: "push", path };
}
