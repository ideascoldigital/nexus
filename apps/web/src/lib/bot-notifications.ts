/**
 * What the notification panel and the system notifications say about a bot's
 * run (spec 31): it needs the user, it finished, or it failed. Pure, for tests.
 */

export type BotNotification = {
  /** The run's id. */
  id: string;
  botId: string;
  /** The project conversation it happened in (spec 44); null on a bot with one conversation. */
  conversationId?: string | null;
  botName: string;
  /** "bot" (has a computer) or "nexus" (a project chat). */
  botKind: string;
  projectName: string | null;
  status: "completed" | "error";
  /** Its reply ends asking the user for something. */
  needsInput: boolean;
  /** Still waiting: it asked, and nothing has been said to it since. */
  waiting: boolean;
  /** One line from the reply or the error. */
  summary: string;
  at: string;
};

/** The chat on screen: a bot, and in a project's chat the conversation open in it. */
export type OpenChat = { botId: string; conversationId: string | null };

/**
 * It happened in the chat you have open, so it is already in front of you:
 * no bell, no system notification. Another conversation of the same project
 * is another chat.
 */
export function isInOpenChat(n: Pick<BotNotification, "botId" | "conversationId">, open: OpenChat | null): boolean {
  if (!open || n.botId !== open.botId) return false;
  return !n.conversationId || !open.conversationId || n.conversationId === open.conversationId;
}

/** A reply or an error, as one short line: no code, cards, markup or links' syntax. */
export function notificationSummary(text: string | null | undefined, max = 140): string {
  if (!text) return "";
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .split("\n")
    .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s*|\d+\.\s+)/, "").replace(/[*_`~]/g, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}

/** The title of the system notification for a run. */
export function notificationTitle(n: Pick<BotNotification, "botName" | "status" | "needsInput">): string {
  if (n.needsInput) return `${n.botName} needs your help`;
  if (n.status === "error") return `${n.botName} ran into a problem`;
  return `${n.botName} finished`;
}

/**
 * The runs worth a system notification since the last look: new ids only, and
 * none on the first look (that is history, not news). `known` is updated.
 */
export function freshNotifications(list: BotNotification[], known: Set<string> | null): { fresh: BotNotification[]; known: Set<string> } {
  if (known === null) return { fresh: [], known: new Set(list.map((n) => n.id)) };
  const fresh = list.filter((n) => !known.has(n.id));
  for (const n of fresh) known.add(n.id);
  return { fresh, known };
}
