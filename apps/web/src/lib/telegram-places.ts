// Where one chat's Telegram goes: the main chat (its own topic there, when the
// main chat has topics) or a group of its own. A project chat's group is
// SandboxConfig.telegramChatId; a bot with a computer of its own keeps its group
// in Settings (`telegram_bot_chat:<botId>`). Either can be muted
// (`telegram_mute:proj:<projectId>`, `telegram_mute:bot:<botId>`): its run
// notices stop, approvals still come.
//
// A group is linked without copying any id: Nexus makes a one-use link,
// t.me/<bot>?startgroup=grp_<code>&admin=…, Telegram asks which group (or a new
// one) and adds the bot as an admin that may manage topics, and the "/start
// grp_<code>" it posts there links that group. The code lives ten minutes and
// works once, so nobody who knows a project's id can take its notices.
//
// A group that turns on Topics becomes a supergroup with a new id; Telegram says
// so once (migrate_to_chat_id) and migrateChat moves everything saved under the
// old id.

import { randomBytes } from "node:crypto";

import { prisma } from "@nexux/db";

export type Place = { k: "proj" | "bot"; id: string };

export const GROUP_PREFIX = "grp_";
export const GROUP_TTL_MS = 10 * 60 * 1000;
/** What the bot asks to be in a group: an admin that may make, pin and tidy topics. */
export const GROUP_ADMIN_RIGHTS = "manage_topics+pin_messages+delete_messages";

const BOT_CHAT = (botId: string) => `telegram_bot_chat:${botId}`;
const MUTE = (p: Place) => `telegram_mute:${p.k}:${p.id}`;
const CODE = (code: string) => `telegram_group_link:${code}`;

/** The scope entry of a bot with a computer of its own (project ids never look like this). */
export const botScopeKey = (botId: string) => `bot:${botId}`;

async function getValue(key: string): Promise<string | null> {
  const row = await prisma.settings.findFirst({ where: { key, isActive: true }, select: { value: true } });
  return row?.value ?? null;
}

async function setValue(key: string, value: string | null, provider = "telegram"): Promise<void> {
  if (value === null) {
    await prisma.settings.deleteMany({ where: { key } });
    return;
  }
  await prisma.settings.upsert({ where: { key }, update: { value, isActive: true }, create: { key, value, provider } });
}

// --- A bot's group, and muting ---------------------------------------------

export async function getBotChat(botId: string): Promise<string | null> {
  return (await getValue(BOT_CHAT(botId)))?.trim() || null;
}

export async function setBotChat(botId: string, chatId: string | null): Promise<void> {
  await setValue(BOT_CHAT(botId), chatId?.trim() || null);
}

/** Every bot with a group of its own: for the poller's routes. */
export async function botChatRows(): Promise<Array<{ chatId: string; projectId: string }>> {
  const rows = await prisma.settings.findMany({ where: { key: { startsWith: "telegram_bot_chat:" }, isActive: true }, select: { key: true, value: true } });
  return rows.map((r) => ({ chatId: r.value, projectId: botScopeKey(r.key.slice("telegram_bot_chat:".length)) }));
}

/** Is `chatId` the group of this bot with a computer of its own? */
export async function isBotOwnChat(chatId: string | number, botId: string): Promise<boolean> {
  return (await getBotChat(botId)) === String(chatId);
}

export async function isMuted(p: Place): Promise<boolean> {
  return (await getValue(MUTE(p))) === "1";
}

export async function setMuted(p: Place, muted: boolean): Promise<void> {
  await setValue(MUTE(p), muted ? "1" : null);
}

/** The group a place has, or null for the main chat. */
export async function groupOf(p: Place): Promise<string | null> {
  if (p.k === "bot") return getBotChat(p.id);
  const cfg = await prisma.sandboxConfig.findUnique({ where: { projectId: p.id }, select: { telegramChatId: true } });
  return cfg?.telegramChatId?.trim() || null;
}

export async function setGroup(p: Place, chatId: string | null): Promise<void> {
  if (p.k === "bot") return setBotChat(p.id, chatId);
  const telegramChatId = chatId?.trim() || null;
  await prisma.sandboxConfig.upsert({ where: { projectId: p.id }, update: { telegramChatId }, create: { projectId: p.id, telegramChatId } });
}

// --- One-use group links ---------------------------------------------------

/** The code in a "/start" argument ("grp_<code>"), or null. Pure. */
export function groupCodeFromStart(arg: string | undefined): string | null {
  if (!arg?.startsWith(GROUP_PREFIX)) return null;
  const code = arg.slice(GROUP_PREFIX.length);
  return /^[A-Za-z0-9_-]{16,58}$/.test(code) ? code : null;
}

/** The stored link back, or null when it is not one or has expired. Pure. */
export function parseGroupLink(raw: string | null | undefined, now = Date.now()): Place | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as { k?: unknown; id?: unknown; expiresAt?: unknown };
    if ((j.k === "proj" || j.k === "bot") && typeof j.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(j.id) && typeof j.expiresAt === "number" && j.expiresAt > now) {
      return { k: j.k, id: j.id };
    }
  } catch {
    /* not ours */
  }
  return null;
}

export function groupLinkUrl(username: string, code: string): string {
  return `https://t.me/${username}?startgroup=${GROUP_PREFIX}${code}&admin=${GROUP_ADMIN_RIGHTS}`;
}

export async function createGroupCode(p: Place, now = Date.now()): Promise<{ code: string; expiresAt: number }> {
  // Old ones go: only the latest link of each place should work.
  const old = await prisma.settings.findMany({ where: { key: { startsWith: "telegram_group_link:" } }, select: { key: true, value: true } });
  for (const r of old) {
    const was = parseGroupLink(r.value, now);
    if (!was || (was.k === p.k && was.id === p.id)) await prisma.settings.deleteMany({ where: { key: r.key } });
  }
  const code = randomBytes(18).toString("base64url");
  const expiresAt = now + GROUP_TTL_MS;
  await setValue(CODE(code), JSON.stringify({ ...p, expiresAt }));
  return { code, expiresAt };
}

/** Use a code: the place it links, once, and only before it expires. */
export async function consumeGroupCode(code: string, now = Date.now()): Promise<Place | null> {
  const row = await prisma.settings.findFirst({ where: { key: CODE(code), isActive: true }, select: { value: true } });
  const place = parseGroupLink(row?.value, now);
  // Two taps at once: only the one that deletes the row links.
  const gone = await prisma.settings.deleteMany({ where: { key: CODE(code) } });
  return place && gone.count === 1 ? place : null;
}

/** What a place is called, for the message in the group. */
export async function placeName(p: Place): Promise<string | null> {
  if (p.k === "proj") {
    const project = await prisma.project.findUnique({ where: { id: p.id }, select: { name: true } });
    return project?.name ?? null;
  }
  const bot = await prisma.bot.findUnique({ where: { id: p.id }, select: { name: true, projectId: true } });
  return bot && bot.projectId === null ? bot.name : null;
}

// --- A group that became a supergroup --------------------------------------

/** Everything saved under the old chat id now points at the new one. */
export async function migrateChat(oldId: string | number, newId: string | number): Promise<void> {
  const from = String(oldId);
  const to = String(newId);
  if (from === to) return;
  await prisma.sandboxConfig.updateMany({ where: { telegramChatId: from }, data: { telegramChatId: to } });
  const rows = await prisma.settings.findMany({
    where: {
      OR: [
        { key: { startsWith: "telegram_bot_chat:" } },
        { key: "telegram_chat_id" },
        { key: { endsWith: ":telegram_chat_id" } },
      ],
    },
    select: { key: true, value: true },
  });
  for (const r of rows) if (r.value.trim() === from) await prisma.settings.update({ where: { key: r.key }, data: { value: to } });
  // What the chat talked to, and its topics, are kept by chat id in the key.
  for (const prefix of ["telegram_active:", "telegram_topics:"]) {
    const old = await prisma.settings.findFirst({ where: { key: `${prefix}${from}` }, select: { value: true } });
    if (!old) continue;
    await setValue(`${prefix}${to}`, old.value);
    await prisma.settings.deleteMany({ where: { key: `${prefix}${from}` } });
  }
}
