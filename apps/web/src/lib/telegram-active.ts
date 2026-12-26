// Who a Telegram chat is talking to. Pick a conversation (or a project, or a
// bot) once and what you write next goes there — no replying to a tagged
// message, no command. One per chat, kept in Settings so a restart keeps it.

import { prisma } from "@nexux/db";

export type Active = { k: "conv" | "proj" | "bot"; id: string };

const KEY = (chatId: string | number) => `telegram_active:${chatId}`;

/** The stored value back, or null for anything that is not one. Pure. */
export function parseActive(raw: string | null | undefined): Active | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<Active>;
    if ((j.k === "conv" || j.k === "proj" || j.k === "bot") && typeof j.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(j.id)) {
      return { k: j.k, id: j.id };
    }
  } catch {
    /* not ours */
  }
  return null;
}

export async function loadActive(chatId: string | number): Promise<Active | null> {
  const row = await prisma.settings.findFirst({ where: { key: KEY(chatId), isActive: true }, select: { value: true } });
  return parseActive(row?.value);
}

export async function saveActive(chatId: string | number, active: Active | null): Promise<void> {
  if (!active) {
    await prisma.settings.deleteMany({ where: { key: KEY(chatId) } });
    return;
  }
  const value = JSON.stringify(active);
  await prisma.settings.upsert({ where: { key: KEY(chatId) }, update: { value, isActive: true }, create: { key: KEY(chatId), value } });
}

export const sameActive = (a: Active | null, b: Active | null) => !!a && !!b && a.k === b.k && a.id === b.id;

/** What the chat is talking to, in words: "acme · First conversation", "acme", "🤖 Redactor". Null when it is gone. */
export async function activeLabel(a: Active): Promise<string | null> {
  if (a.k === "conv") {
    const c = await prisma.botConversation.findUnique({
      where: { id: a.id },
      select: { title: true, settledAt: true, bot: { select: { project: { select: { name: true } } } } },
    });
    if (!c || c.settledAt) return null;
    return `${c.bot.project?.name ?? "?"} · ${c.title ?? "Untitled"}`;
  }
  const bot = await prisma.bot.findUnique({ where: { id: a.id }, select: { name: true, kind: true, projectId: true, project: { select: { name: true } } } });
  if (!bot) return null;
  if (a.k === "proj") return bot.kind === "nexus" ? (bot.project?.name ?? "?") : null;
  return bot.projectId === null ? `🤖 ${bot.name}` : null;
}
