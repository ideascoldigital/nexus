// One Telegram topic per conversation and per bot. Where the chat has topics —
// the private chat with the bot once Threaded Mode is on in @BotFather (Bot API
// 9.4), or a group with Topics where the bot is an admin — each project
// conversation, project and bot with a computer of its own gets a topic of its
// own, made the first time something goes there. What you write in a topic goes
// to its conversation; its answers and notices come back into it. No "Chat
// here", no tags to reply to.
//
// The map is per chat, in Settings (`telegram_topics:<chatId>`): a list of
// [thread id, target], newest last. A thread points at one target; a target may
// have had several threads (a project's topic becomes its conversation's once
// the first answer says which one) — the newest is where things go. A topic the
// user deleted is forgotten the first time a send to it fails, and made again.
// Where the chat has no topics everything works as before (telegram-active.ts).
// Off with the setting `telegram_topics` = "off".

import { prisma } from "@nexux/db";

import { callApi, callApiRaw, escapeHtml } from "./telegram";
import { activeLabel, parseActive, sameActive, type Active } from "./telegram-active";
import { findSetting } from "./workspace";

export type Topics = Array<[number, string]>;

const KEY = (chatId: string | number) => `telegram_topics:${chatId}`;
const KEEP = 200;
const CAPABILITY_TTL_MS = 5 * 60_000;

export const keyOf = (a: Active): string => `${a.k}:${a.id}`;

export function parseKey(key: string): Active | null {
  const i = key.indexOf(":");
  return i > 0 ? parseActive(JSON.stringify({ k: key.slice(0, i), id: key.slice(i + 1) })) : null;
}

/** The stored map back, dropping anything that is not an entry. Pure. */
export function parseTopics(raw: string | null | undefined): Topics {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (e): e is [number, string] => Array.isArray(e) && Number.isInteger(e[0]) && e[0] > 0 && typeof e[1] === "string" && parseKey(e[1]) !== null,
    );
  } catch {
    return [];
  }
}

/** The newest thread of a target. Pure. */
export function threadOf(list: Topics, a: Active): number | null {
  const key = keyOf(a);
  for (let i = list.length - 1; i >= 0; i--) if (list[i][1] === key) return list[i][0];
  return null;
}

/** What a thread talks to. Pure. */
export function targetOf(list: Topics, thread: number): Active | null {
  const e = list.find(([t]) => t === thread);
  return e ? parseKey(e[1]) : null;
}

/** The thread now talks to `a` (moved to the end: the newest for it). Pure. */
export function bind(list: Topics, thread: number, a: Active): Topics {
  return [...list.filter(([t]) => t !== thread), [thread, keyOf(a)] as [number, string]].slice(-KEEP);
}

export function unbind(list: Topics, thread: number): Topics {
  return list.filter(([t]) => t !== thread);
}

async function load(chatId: string | number): Promise<Topics> {
  const row = await prisma.settings.findFirst({ where: { key: KEY(chatId), isActive: true }, select: { value: true } });
  return parseTopics(row?.value);
}

async function save(chatId: string | number, list: Topics): Promise<void> {
  if (list.length === 0) {
    await prisma.settings.deleteMany({ where: { key: KEY(chatId) } });
    return;
  }
  const value = JSON.stringify(list);
  await prisma.settings.upsert({ where: { key: KEY(chatId) }, update: { value, isActive: true }, create: { key: KEY(chatId), value } });
}

export async function targetOfThread(chatId: string | number, thread: number): Promise<Active | null> {
  return targetOf(await load(chatId), thread);
}

export async function bindThread(chatId: string | number, thread: number, a: Active): Promise<void> {
  await save(chatId, bind(await load(chatId), thread, a));
}

export async function unbindThread(chatId: string | number, thread: number): Promise<void> {
  await save(chatId, unbind(await load(chatId), thread));
}

// --- Can this chat have topics? -------------------------------------------

type Capability = { at: number; on: boolean };
const CAP_KEY = Symbol.for("nexux.telegramTopicsCap");
const gCap = globalThis as unknown as Record<symbol, Map<string, Capability> | undefined>;
const caps = () => (gCap[CAP_KEY] ??= new Map<string, Capability>());

/** For tests, and to stop trying where Telegram refused to make one. */
export function setTopicsOn(chatId: string | number, on: boolean): void {
  caps().set(String(chatId), { at: Date.now(), on });
}

/**
 * The private chat: the bot's Threaded Mode (getMe's has_topics_enabled). A
 * group: it is a forum (getChat's is_forum) — the bot must also be allowed to
 * manage topics, which only trying tells.
 */
export async function topicsOn(token: string, chatId: string | number): Promise<boolean> {
  if ((await findSetting("telegram_topics")) === "off") return false;
  const id = String(chatId);
  const hit = caps().get(id);
  if (hit && Date.now() - hit.at < CAPABILITY_TTL_MS) return hit.on;
  let on: boolean;
  if (Number(id) < 0) {
    const chat = (await callApi(token, "getChat", { chat_id: id })) as { is_forum?: boolean } | null;
    on = chat?.is_forum === true;
  } else {
    const me = (await callApi(token, "getMe", {})) as { has_topics_enabled?: boolean } | null;
    on = me?.has_topics_enabled === true;
  }
  setTopicsOn(id, on);
  return on;
}

// --- Making and using topics ----------------------------------------------

/** Telegram's own topic colours: projects green, conversations blue, bots yellow. */
const COLOR: Record<Active["k"], number> = { proj: 9367192, conv: 7140603, bot: 16766590 };

/** Topic names may be 128 characters. Pure. */
export function topicName(label: string): string {
  const t = label.trim() || "Nexus";
  return t.length <= 128 ? t : `${t.slice(0, 127)}…`;
}

const GONE = /thread not found|TOPIC_DELETED|TOPIC_ID_INVALID|message thread/i;
const CLOSED = /TOPIC_CLOSED/i;
const REFUSED = /FORBIDDEN|not enough rights|not a forum|TOPICS?_DISABLED|CHAT_NOT_MODIFIED|method is available only/i;

/** The target's topic, made (with a first line saying what it is) when it has none. Null when it cannot be. */
export async function ensureTopic(token: string, chatId: string | number, a: Active): Promise<number | null> {
  const existing = threadOf(await load(chatId), a);
  if (existing !== null) return existing;
  const label = await activeLabel(a);
  if (!label) return null;
  const made = await callApiRaw(token, "createForumTopic", { chat_id: chatId, name: topicName(label), icon_color: COLOR[a.k] });
  const thread = (made.result as { message_thread_id?: number } | null)?.message_thread_id;
  if (typeof thread !== "number") {
    if (made.error && REFUSED.test(made.error)) setTopicsOn(chatId, false);
    return null;
  }
  await bindThread(chatId, thread, a);
  await callApi(token, "sendMessage", {
    chat_id: chatId,
    message_thread_id: thread,
    text: `${a.k === "bot" ? "🤖" : "💬"} <b>${escapeHtml(label)}</b>\nWrite here and it goes to this ${a.k === "bot" ? "bot" : a.k === "proj" ? "project" : "conversation"} — no need to reply to anything. Its answers and notices come here.`,
    parse_mode: "HTML",
  });
  return thread;
}

/**
 * Where an answer for `target` goes: the topic it was asked from when that is
 * its topic (or a topic of nobody yet, or the project's that now has a
 * conversation), else the target's own topic.
 */
async function threadForReply(token: string, chatId: string | number, target: Active, fromThread?: number): Promise<number | null> {
  if (fromThread !== undefined) {
    const bound = await targetOfThread(chatId, fromThread);
    if (!bound || (bound.k === "proj" && target.k === "conv")) {
      await bindThread(chatId, fromThread, target);
      return fromThread;
    }
    if (sameActive(bound, target)) return fromThread;
  }
  return ensureTopic(token, chatId, target);
}

/**
 * Send a message about `target`: into its topic where the chat has topics,
 * else as before (in `fromThread`, if it came from one). The sent message, or
 * null.
 */
export async function deliver(
  token: string,
  chatId: string | number,
  target: Active | null,
  body: Record<string, unknown>,
  fromThread?: number,
): Promise<{ message_id: number; thread?: number } | null> {
  // A bot's own group is that bot: a topic named after it would add nothing.
  if (target?.k === "bot" && (await (await import("./telegram-places")).isBotOwnChat(chatId, target.id))) target = null;
  if (target && (await topicsOn(token, chatId))) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const thread = await threadForReply(token, chatId, target, fromThread);
      if (thread === null) break;
      const sent = await callApiRaw(token, "sendMessage", { ...body, chat_id: chatId, message_thread_id: thread });
      const id = (sent.result as { message_id?: number } | null)?.message_id;
      if (typeof id === "number") return { message_id: id, thread };
      if (sent.error && CLOSED.test(sent.error)) {
        await callApi(token, "reopenForumTopic", { chat_id: chatId, message_thread_id: thread });
        continue;
      }
      if (sent.error && GONE.test(sent.error)) {
        // The user deleted it: forget it, and make a new one.
        await unbindThread(chatId, thread);
        if (thread === fromThread) fromThread = undefined;
        continue;
      }
      break;
    }
  }
  const sent = (await callApi(token, "sendMessage", {
    ...body,
    chat_id: chatId,
    ...(fromThread !== undefined ? { message_thread_id: fromThread } : {}),
  })) as { message_id?: number } | null;
  return typeof sent?.message_id === "number" ? { message_id: sent.message_id, thread: fromThread } : null;
}

/** The thread an answer about `target` will go to, for "typing…": no topic is made for it. */
export async function peekThread(token: string, chatId: string | number, target: Active, fromThread?: number): Promise<number | undefined> {
  if (!(await topicsOn(token, chatId))) return fromThread;
  return threadOf(await load(chatId), target) ?? fromThread;
}

/**
 * A conversation was marked done in Nexus: its topics say so, get a ✅ in the
 * name and stop taking messages for it. Best effort, never throws.
 */
export async function settleTopics(target: Active): Promise<void> {
  try {
    const rows = await prisma.settings.findMany({ where: { key: { startsWith: "telegram_topics:" }, isActive: true }, select: { key: true, value: true } });
    const key = keyOf(target);
    const mine = rows
      .map((r) => ({ chat: r.key.slice("telegram_topics:".length), list: parseTopics(r.value) }))
      .filter((r) => r.list.some(([, k]) => k === key));
    if (mine.length === 0) return;
    const { getBotToken } = await import("./telegram");
    const token = await getBotToken();
    if (!token) return;
    const label = (await doneLabel(target)) ?? "Done";
    for (const { chat, list } of mine) {
      for (const [thread] of list.filter(([, k]) => k === key)) {
        await callApi(token, "sendMessage", {
          chat_id: chat,
          message_thread_id: thread,
          text: "✅ Marked done in Nexus. To keep going, start a new conversation with /ask.",
        });
        await callApi(token, "editForumTopic", { chat_id: chat, message_thread_id: thread, name: topicName(`✅ ${label}`) });
        await callApi(token, "closeForumTopic", { chat_id: chat, message_thread_id: thread });
      }
      await save(chat, list.filter(([, k]) => k !== key));
    }
  } catch (err) {
    console.warn("[telegram] settle topic failed:", err instanceof Error ? err.message : err);
  }
}

async function doneLabel(target: Active): Promise<string | null> {
  if (target.k !== "conv") return null;
  const c = await prisma.botConversation.findUnique({
    where: { id: target.id },
    select: { title: true, bot: { select: { project: { select: { name: true } } } } },
  });
  return c ? `${c.bot.project?.name ?? "?"} · ${c.title ?? "Untitled"}` : null;
}
