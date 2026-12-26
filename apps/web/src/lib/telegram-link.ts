// "Link Telegram": instead of copying a chat id into Settings, the app makes a
// one-use link (t.me/<bot>?start=link_<code>). Tapping Start in Telegram sends
// the code back, and that chat becomes the main one. The code lives ten
// minutes and works once, so nobody who finds the bot's name can claim it.

import { randomBytes, timingSafeEqual } from "node:crypto";

import { prisma } from "@nexux/db";

const CODE_KEY = "telegram_link_code";
export const LINK_PREFIX = "link_";
export const LINK_TTL_MS = 10 * 60 * 1000;

type Stored = { code: string; expiresAt: number };

/** The stored code, or null when there is none, it is garbled or it has expired. Pure. */
export function parseStored(raw: string | null | undefined, now = Date.now()): Stored | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<Stored>;
    if (typeof j.code === "string" && j.code.length >= 16 && typeof j.expiresAt === "number" && j.expiresAt > now) {
      return { code: j.code, expiresAt: j.expiresAt };
    }
  } catch {
    /* not ours */
  }
  return null;
}

/** The code in a "/start" argument ("link_<code>"), or null. Pure. */
export function codeFromStart(arg: string | undefined): string | null {
  if (!arg?.startsWith(LINK_PREFIX)) return null;
  const code = arg.slice(LINK_PREFIX.length);
  return /^[A-Za-z0-9_-]{16,64}$/.test(code) ? code : null;
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** A fresh code, replacing any earlier one. */
export async function createLinkCode(now = Date.now()): Promise<{ code: string; expiresAt: number }> {
  const stored: Stored = { code: randomBytes(18).toString("base64url"), expiresAt: now + LINK_TTL_MS };
  const value = JSON.stringify(stored);
  await prisma.settings.upsert({ where: { key: CODE_KEY }, update: { value, isActive: true }, create: { key: CODE_KEY, value } });
  return stored;
}

/** Use the code: true once, and only before it expires. A wrong guess leaves the real one alone. */
export async function consumeLinkCode(code: string, now = Date.now()): Promise<boolean> {
  const row = await prisma.settings.findFirst({ where: { key: CODE_KEY, isActive: true }, select: { value: true, updatedAt: true } });
  const stored = parseStored(row?.value, now);
  if (!stored || !same(stored.code, code)) return false;
  // deleteMany on this very row (values are encrypted at rest, so they cannot be matched): two
  // taps at once still use it once, the second finds nothing to delete.
  const gone = await prisma.settings.deleteMany({ where: { key: CODE_KEY, updatedAt: row!.updatedAt } });
  return gone.count === 1;
}

/** Make this chat the main one: the id every command and notice goes to. */
export async function linkChat(chatId: number | string): Promise<void> {
  const value = String(chatId);
  await prisma.settings.upsert({
    where: { key: "telegram_chat_id" },
    update: { value, isActive: true },
    create: { key: "telegram_chat_id", value, provider: "telegram" },
  });
  // One saved from inside another workspace shadows the bare one for that workspace.
  await prisma.settings.updateMany({ where: { key: { endsWith: ":telegram_chat_id" } }, data: { value } });
}
