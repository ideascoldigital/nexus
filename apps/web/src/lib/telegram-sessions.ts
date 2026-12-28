// Talk to the project chats ("sessions") from Telegram, with buttons.
//
//   /start, /help     a home with four buttons: Sessions, Ask, Tasks, Sandboxes
//   /sessions         one button per conversation — and, in the global chat, per bot
//                     with a computer of its own; a tap opens its detail: state,
//                     the last reply, the choices it offers as buttons, and
//                     Message / Refresh / Back
//   /ask              a button per project; a tap starts a chat with it
//   /ask <project> <text>   the same in one line
//   💬 Chat here      on a conversation, project or bot: from then on what you write
//                     goes there (telegram-active.ts) — until you pick another or stop
//   /sandboxes        sandboxes and the apps on this Mac, with pause / resume /
//                     destroy / stop / start buttons (telegram-controls.ts)
//   reply to a message tagged #conv_<id>, #ask_<botId> or #bot_<botId>   queues it there too
//
// The answer of a message comes back to the chat when it is in. If it ends with
// a ```choices block, its options arrive as buttons, and a tap sends that
// option as the next message. Same scope rule as the other commands: scope null
// (the global chat) sees every project, a project chat only its own.

import { prisma } from "@nexux/db";

import { parseChoices } from "./bot-choices";
import { callApi, escapeHtml, handleCommand, type ChatScope } from "./telegram";
import { activeLabel, loadActive, sameActive, saveActive, type Active } from "./telegram-active";
import { bindThread, deliver, ensureTopic, peekThread, targetOfThread, topicsOn, unbindThread } from "./telegram-topics";
import {
  controlsView,
  destroyConfirmView,
  destroySandbox,
  restartProcess,
  stopProcess,
  toggleSandbox,
  type ControlResult,
} from "./telegram-controls";

export const TAG_CONV = /#conv_([a-z0-9]+)/i;
export const TAG_ASK = /#ask_([a-z0-9]+)/i;
export const TAG_BOT = /#bot_([a-z0-9]+)/i;

const LIST_LIMIT = 8;
/** How long the reply is awaited before giving up (the run itself goes on). */
const WAIT_MS = 30 * 60 * 1000;
const POLL_MS = 3000;
const MAX_REPLY = 3500;
/** The detail view shows more of the last reply than the list does. */
const DETAIL_REPLY = 1800;

export type Button = { text: string; callback_data: string };
export type View = { text: string; keyboard: Button[][] };

type RunState = { status: string; needsInput?: boolean } | null;

export function sessionIcon(run: RunState): string {
  if (!run) return "💤";
  if (run.status === "running" || run.status === "queued") return "⏳";
  if (run.status === "error") return "❌";
  if (run.status === "canceled") return "⏹";
  return run.needsInput ? "⚠️" : "✅";
}

export function sessionState(run: RunState): string {
  if (!run) return "no messages yet";
  if (run.status === "running" || run.status === "queued") return "working";
  if (run.status === "error") return "failed";
  if (run.status === "canceled") return "stopped";
  return run.needsInput ? "waiting for you" : "idle";
}

/** The text of a reply, cut for a chat message; the whole thing stays in Nexus. */
export function clipReply(text: string, max = MAX_REPLY): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}

export function parseAsk(text: string): { project: string; prompt: string } | null {
  const m = text.match(/^\/ask(?:@\S+)?\s+("[^"]+"|'[^']+'|\S+)\s+([\s\S]+)$/);
  if (!m) return null;
  return { project: m[1].replace(/^["']|["']$/g, ""), prompt: m[2].trim() };
}

// --- What a button carries (Telegram allows 64 bytes) ---------------------

export type Nav =
  | { to: "home" | "sessions" | "projects" | "tasks" | "sandboxes" }
  | { to: "view" | "message" | "bot" | "messageBot"; id: string }
  | { to: "ask"; id: string }
  | { to: "stopChat" }
  | { to: "toggleSandbox" | "destroy" | "destroyYes" | "stopApp" | "startApp"; id: string }
  | { to: "choice"; id: string; index: number };

const NAV = /^nx:([a-z])(?::([A-Za-z0-9_]+))?(?::(\d{1,2}))?$/;

export function parseNav(data: string | undefined): Nav | null {
  const m = data?.match(NAV);
  if (!m) return null;
  const [, k, id, n] = m;
  switch (k) {
    case "h": return { to: "home" };
    case "s": return { to: "sessions" };
    case "p": return { to: "projects" };
    case "t": return { to: "tasks" };
    case "b": return { to: "sandboxes" };
    case "v": return id ? { to: "view", id } : null;
    case "m": return id ? { to: "message", id } : null;
    case "a": return id ? { to: "ask", id } : null;
    case "o": return id ? { to: "bot", id } : null;
    case "n": return id ? { to: "messageBot", id } : null;
    case "x": return { to: "stopChat" };
    case "e": return id ? { to: "toggleSandbox", id } : null;
    case "d": return id ? { to: "destroy", id } : null;
    case "y": return id ? { to: "destroyYes", id } : null;
    case "z": return id ? { to: "stopApp", id } : null;
    case "r": return id ? { to: "startApp", id } : null;
    case "c": return id && n !== undefined ? { to: "choice", id, index: Number(n) } : null;
    default: return null;
  }
}

const HOME_BUTTON: Button = { text: "🏠 Home", callback_data: "nx:h" };

export function choiceButtons(runId: string, options: string[]): Button[][] {
  return options.map((o, i) => [{ text: o.length > 40 ? `${o.slice(0, 39)}…` : o, callback_data: `nx:c:${runId}:${i}` }]);
}

// --- Views ----------------------------------------------------------------

export function homeView(scope: ChatScope, chattingWith: string | null = null, topics = false, looseTopic = false): View {
  const note = !scope
    ? "This chat sees every project."
    : scope.size === 1
      ? [...scope][0].startsWith("bot:")
        ? "This group is one bot's: just write here and it goes to that bot."
        : "This group is one project's: just write here and it goes to that project's chat."
      : `This chat is shared by ${scope.size} projects or bots.`;
  const keyboard: Button[][] = [
    [{ text: "💬 Sessions", callback_data: "nx:s" }, { text: "✍️ Ask", callback_data: "nx:p" }],
    [{ text: "📋 Tasks", callback_data: "nx:t" }, { text: "🖥 Sandboxes & apps", callback_data: "nx:b" }],
  ];
  if (chattingWith && !topics) keyboard.unshift([{ text: "✖ Stop chatting", callback_data: "nx:x" }]);
  const how = looseTopic
    ? "This topic talks to nothing yet: pick a conversation in <b>Sessions</b> or a project in <b>Ask</b>, and it becomes that one's topic."
    : topics
      ? "Each conversation and bot has its <b>own topic</b> here — write in it and it goes there. Open one with <b>Sessions</b> or <b>Ask</b>."
      : chattingWith
        ? `🎯 Chatting with <b>${escapeHtml(chattingWith)}</b> — just write, I'll send it there.`
        : "Pick a conversation with <b>Sessions</b> or <b>Ask</b>, tap <b>Chat here</b>, and then just write.";
  return {
    text: [
      "<b>Nexus</b> — what do you want to do?",
      "",
      how,
      "",
      "💬 <b>Sessions</b> — your conversations and bots",
      "✍️ <b>Ask</b> — start work in a project",
      "📋 <b>Tasks</b> · 🖥 <b>Sandboxes &amp; apps</b> — what ran, what is on, and switch it off",
      "",
      `<i>${escapeHtml(note)}</i>`,
    ].join("\n"),
    keyboard,
  };
}

/** The home, with who this chat is talking to (when that is still around). */
export async function homeFor(scope: ChatScope, chatId: string | number, token?: string, thread?: number): Promise<View> {
  const active = await loadActive(chatId);
  const label = active ? await activeLabel(active) : null;
  if (active && !label) await saveActive(chatId, null);
  const topics = token ? await topicsOn(token, chatId) : false;
  const loose = topics && thread !== undefined && !(await targetOfThread(chatId, thread));
  return homeView(scope, label, topics, loose);
}

/** The words on the button that makes a chat talk to something. */
const chatHere = (topics: boolean) => (topics ? "🧵 Open its topic" : "💬 Chat here");

const projectOf = (scope: ChatScope) => (scope ? { in: [...scope] } : { not: null });

const BOT_LIMIT = 6;

/** Bots with a computer of their own that spoke most recently (the global chat only). */
async function recentBots(scope: ChatScope) {
  // A group sees the bots it belongs to; the main chat, all of them.
  const own = scope ? [...scope].filter((e) => e.startsWith("bot:")).map((e) => e.slice(4)) : null;
  if (own && own.length === 0) return [];
  const bots = await prisma.bot.findMany({
    where: { projectId: null, ...(own ? { id: { in: own } } : {}) },
    select: { id: true, name: true, runs: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, needsInput: true, createdAt: true } } },
  });
  return bots
    .filter((b) => b.runs.length > 0)
    .sort((a, b) => b.runs[0].createdAt.getTime() - a.runs[0].createdAt.getTime())
    .slice(0, BOT_LIMIT);
}

export async function sessionsView(scope: ChatScope): Promise<View> {
  const [convs, bots] = await Promise.all([
    prisma.botConversation.findMany({
      where: { settledAt: null, bot: { projectId: projectOf(scope) } },
      orderBy: { lastActivityAt: "desc" },
      take: LIST_LIMIT,
      include: {
        bot: { select: { project: { select: { name: true } } } },
        runs: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, needsInput: true } },
      },
    }),
    recentBots(scope),
  ]);
  if (convs.length === 0 && bots.length === 0) return { text: "No conversations yet.", keyboard: [[HOME_BUTTON]] };
  const keyboard = [
    ...convs.map((c): Button[] => [
      {
        text: `${sessionIcon(c.runs[0] ?? null)} ${clipReply(c.bot.project?.name ?? "?", 16)} · ${clipReply(c.title ?? "Untitled", 24)}`,
        callback_data: `nx:v:${c.id}`,
      },
    ]),
    ...bots.map((b): Button[] => [{ text: `${sessionIcon(b.runs[0])} 🤖 ${clipReply(b.name, 32)}`, callback_data: `nx:o:${b.id}` }]),
    [HOME_BUTTON],
  ];
  const parts = [convs.length > 0 ? `${convs.length} project conversation${convs.length === 1 ? "" : "s"}` : "", bots.length > 0 ? `${bots.length} bot${bots.length === 1 ? "" : "s"} (🤖)` : ""];
  return { text: `<b>Sessions</b> · ${parts.filter(Boolean).join(" · ")}\nTap one to see it and write to it.`, keyboard };
}

export async function detailView(scope: ChatScope, convId: string, topics = false): Promise<View | null> {
  const conv = await prisma.botConversation.findUnique({
    where: { id: convId },
    include: {
      bot: { select: { projectId: true, project: { select: { name: true } } } },
      runs: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, needsInput: true, result: true, error: true } },
    },
  });
  if (!conv || !inScope(scope, conv.bot.projectId)) return null;
  const run = conv.runs[0] ?? null;
  const raw = run?.status === "error" ? (run.error ?? "") : (run?.result ?? "");
  const choices = parseChoices(raw);
  const body = clipReply(choices ? choices.body : raw, DETAIL_REPLY);
  const lines = [
    `${sessionIcon(run)} <b>${escapeHtml(conv.title ?? "Untitled")}</b>`,
    `<code>${escapeHtml(conv.bot.project?.name ?? "?")}</code> · ${conv.place} · ${sessionState(run)}`,
    ...(body ? ["", escapeHtml(body)] : []),
    ...(choices ? ["", `<b>${escapeHtml(choices.question)}</b>`] : []),
    "",
    `#conv_${conv.id}`,
  ];
  const keyboard = [
    ...(run && choices ? choiceButtons(run.id, choices.options) : []),
    [
      { text: chatHere(topics), callback_data: `nx:m:${conv.id}` },
      { text: "🔄 Refresh", callback_data: `nx:v:${conv.id}` },
    ],
    [{ text: "⬅ Sessions", callback_data: "nx:s" }, HOME_BUTTON],
  ];
  return { text: lines.join("\n"), keyboard };
}

/** A bot with a computer of its own: its last run, and how to write to it. */
export async function botDetailView(scope: ChatScope, botId: string, topics = false): Promise<View | null> {
  const bot = await prisma.bot.findUnique({
    where: { id: botId },
    select: {
      name: true,
      role: true,
      projectId: true,
      runs: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, needsInput: true, result: true, error: true } },
    },
  });
  if (!bot || bot.projectId !== null || !botInScope(scope, botId)) return null;
  const run = bot.runs[0] ?? null;
  const raw = run?.status === "error" ? (run.error ?? "") : (run?.result ?? "");
  const choices = parseChoices(raw);
  const body = clipReply(choices ? choices.body : raw, DETAIL_REPLY);
  const lines = [
    `${sessionIcon(run)} 🤖 <b>${escapeHtml(bot.name)}</b>`,
    `${bot.role ? `${escapeHtml(bot.role)} · ` : ""}${sessionState(run)}`,
    ...(body ? ["", escapeHtml(body)] : []),
    ...(choices ? ["", `<b>${escapeHtml(choices.question)}</b>`] : []),
    "",
    `#bot_${botId}`,
  ];
  const keyboard = [
    ...(run && choices ? choiceButtons(run.id, choices.options) : []),
    [
      { text: chatHere(topics), callback_data: `nx:n:${botId}` },
      { text: "🔄 Refresh", callback_data: `nx:o:${botId}` },
    ],
    [{ text: "⬅ Sessions", callback_data: "nx:s" }, HOME_BUTTON],
  ];
  return { text: lines.join("\n"), keyboard };
}

export async function projectsView(scope: ChatScope): Promise<View> {
  const bots = await prisma.bot.findMany({
    where: { kind: "nexus", projectId: projectOf(scope) },
    select: { id: true, project: { select: { name: true } } },
    orderBy: { updatedAt: "desc" },
    take: 12,
  });
  if (bots.length === 0) return { text: "No projects here yet.", keyboard: [[HOME_BUTTON]] };
  const keyboard = bots.map((b): Button[] => [{ text: `✍️ ${clipReply(b.project?.name ?? "?", 32)}`, callback_data: `nx:a:${b.id}` }]);
  keyboard.push([HOME_BUTTON]);
  return { text: "<b>Ask</b> — in which project?", keyboard };
}

// --- Sending --------------------------------------------------------------

export async function sendView(token: string, chatId: number | string, view: View, thread?: number): Promise<void> {
  await callApi(token, "sendMessage", {
    chat_id: chatId,
    ...(thread !== undefined ? { message_thread_id: thread } : {}),
    text: view.text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: view.keyboard },
  });
}

async function editView(token: string, msg: { chat: { id: number }; message_id: number }, view: View): Promise<void> {
  // "message is not modified" (a refresh with nothing new) comes back as a failure: harmless.
  await callApi(token, "editMessageText", {
    chat_id: msg.chat.id,
    message_id: msg.message_id,
    text: view.text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: view.keyboard },
  });
}

function inScope(scope: ChatScope, projectId: string | null): boolean {
  return !scope || (projectId !== null && scope.has(projectId));
}

/** A bot with a computer of its own: the main chat, or a group that is its own. */
function botInScope(scope: ChatScope, botId: string): boolean {
  return !scope || scope.has(`bot:${botId}`);
}

type Callback = {
  id: string;
  data?: string;
  message?: { message_id: number; text?: string; chat: { id: number }; message_thread_id?: number; is_topic_message?: boolean };
};

/** A tap on one of this module's buttons. */
export async function handleNavCallback(token: string, scope: ChatScope, cb: Callback): Promise<void> {
  const nav = parseNav(cb.data);
  const msg = cb.message;
  const answer = (text?: string) => callApi(token, "answerCallbackQuery", { callback_query_id: cb.id, ...(text ? { text } : {}) });
  if (!nav || !msg) {
    await answer("Unknown button.");
    return;
  }
  const thread = msg.is_topic_message ? msg.message_thread_id : undefined;
  const topics = await topicsOn(token, msg.chat.id);
  switch (nav.to) {
    case "home":
      await editView(token, msg, await homeFor(scope, msg.chat.id, token, thread));
      break;
    case "stopChat":
      await saveActive(msg.chat.id, null);
      await editView(token, msg, await homeFor(scope, msg.chat.id, token, thread));
      return void (await answer("Stopped. Pick a conversation to talk to another."));
    case "sessions":
      await editView(token, msg, await sessionsView(scope));
      break;
    case "projects":
      await editView(token, msg, await projectsView(scope));
      break;
    case "tasks": {
      const text = await handleCommand(scope, "/tasks");
      await editView(token, msg, { text, keyboard: [[HOME_BUTTON]] });
      break;
    }
    case "sandboxes":
      await editView(token, msg, await controlsView(scope));
      break;
    case "toggleSandbox":
    case "destroyYes":
    case "stopApp":
    case "startApp": {
      const run: Record<string, (s: ChatScope, id: string) => Promise<ControlResult>> = {
        toggleSandbox,
        destroyYes: destroySandbox,
        stopApp: stopProcess,
        startApp: restartProcess,
      };
      const out = await run[nav.to](scope, nav.id);
      if (out.view) await editView(token, msg, out.view);
      return void (await answer(out.toast));
    }
    case "destroy": {
      const view = await destroyConfirmView(scope, nav.id);
      if (!view) return void (await answer("Sandbox not found."));
      await editView(token, msg, view);
      break;
    }
    case "view": {
      const view = await detailView(scope, nav.id, topics);
      if (!view) return void (await answer("Conversation not found."));
      await editView(token, msg, view);
      break;
    }
    case "bot": {
      const view = await botDetailView(scope, nav.id, topics);
      if (!view) return void (await answer("Bot not found."));
      await editView(token, msg, view);
      break;
    }
    case "messageBot": {
      const bot = await prisma.bot.findUnique({ where: { id: nav.id }, select: { id: true, name: true, projectId: true } });
      if (!bot || bot.projectId !== null || !botInScope(scope, bot.id)) return void (await answer("Bot not found."));
      await chatWith(token, msg, scope, { k: "bot", id: bot.id }, `🤖 ${bot.name}`, `nx:o:${bot.id}`);
      return void (await answer(`Chatting with ${bot.name}`));
    }
    case "message": {
      const conv = await prisma.botConversation.findUnique({
        where: { id: nav.id },
        select: { id: true, title: true, settledAt: true, bot: { select: { projectId: true, project: { select: { name: true } } } } },
      });
      if (!conv || !inScope(scope, conv.bot.projectId)) return void (await answer("Conversation not found."));
      if (conv.settledAt) return void (await answer("That conversation is marked done."));
      const label = `${conv.bot.project?.name ?? "?"} · ${conv.title ?? "Untitled"}`;
      await chatWith(token, msg, scope, { k: "conv", id: conv.id }, label, `nx:v:${conv.id}`);
      return void (await answer(`Chatting with ${label}`));
    }
    case "ask": {
      const bot = await prisma.bot.findUnique({ where: { id: nav.id }, select: { id: true, kind: true, projectId: true, project: { select: { name: true } } } });
      if (!bot || bot.kind !== "nexus" || !inScope(scope, bot.projectId)) return void (await answer("Project not found."));
      const label = bot.project?.name ?? "";
      await chatWith(token, msg, scope, { k: "proj", id: bot.id }, label, "nx:s");
      return void (await answer(`Chatting with ${label}`));
    }
    case "choice": {
      const run = await prisma.botRun.findUnique({
        where: { id: nav.id },
        select: { id: true, botId: true, conversationId: true, result: true, bot: { select: { projectId: true } } },
      });
      const option = run ? parseChoices(run.result)?.options[nav.index] : undefined;
      if (!run || option === undefined || !inScope(scope, run.bot.projectId)) return void (await answer("That choice is gone."));
      // The buttons go, so a second tap cannot answer twice.
      await callApi(token, "editMessageText", {
        chat_id: msg.chat.id,
        message_id: msg.message_id,
        text: `${(msg.text ?? "").slice(0, 3500)}\n\n✅ ${option}`,
        reply_markup: { inline_keyboard: [] },
      });
      await sendAndRelay(run.botId, run.conversationId, option, msg.chat.id, token, thread);
      break;
    }
  }
  await answer();
}

/**
 * Make this chat talk to `target` from now on, and say so, with how to get out.
 * Where the chat has topics: the target's topic instead — this one, if it talks
 * to nothing yet, else its own (made now if it has none).
 */
async function chatWith(token: string, msg: NonNullable<Callback["message"]>, scope: ChatScope, target: Active, label: string, openData: string): Promise<void> {
  void scope;
  if (await topicsOn(token, msg.chat.id)) {
    const here = msg.is_topic_message ? msg.message_thread_id : undefined;
    if (here !== undefined && !(await targetOfThread(msg.chat.id, here))) {
      await bindThread(msg.chat.id, here, target);
      await editView(token, msg, {
        text: `🧵 This topic is now <b>${escapeHtml(label)}</b>.\n\nJust write here — no need to reply to anything. Its answers come here.`,
        keyboard: [[{ text: "📂 Open", callback_data: openData }, HOME_BUTTON]],
      });
      return;
    }
    const thread = await ensureTopic(token, msg.chat.id, target);
    if (thread !== null) {
      await editView(token, msg, {
        text: `🧵 <b>${escapeHtml(label)}</b> has its own topic — open it from the list of topics and write there.`,
        keyboard: [[{ text: "📂 Open", callback_data: openData }, HOME_BUTTON]],
      });
      return;
    }
    // Telegram would not make one: as before, this chat talks to it.
  }
  await saveActive(msg.chat.id, target);
  await editView(token, msg, {
    text: `🎯 Chatting with <b>${escapeHtml(label)}</b>\n\nJust write your message — no need to reply to anything. I'll answer here when it finishes.`,
    keyboard: [[{ text: "📂 Open", callback_data: openData }, { text: "✖ Stop chatting", callback_data: "nx:x" }], [HOME_BUTTON]],
  });
}

// --- Messages into a conversation -----------------------------------------

/**
 * Runs whose answer this module sends itself: the proactive notice
 * (telegram-notify.ts) must not repeat it. On globalThis, as Next bundles the
 * routes that end a run and this poller apart.
 */
const RELAY_KEY = Symbol.for("nexux.telegramRelaying");
const gRelay = globalThis as unknown as Record<symbol, Set<string> | undefined>;
export const relaying = (): Set<string> => (gRelay[RELAY_KEY] ??= new Set<string>());

/**
 * Queue a message — in a project's conversation, a project's open one, or a bot
 * with a computer of its own (booted if it has none up) — and send its answer to
 * the chat when it is in.
 */
async function sendAndRelay(botId: string, conversationId: string | null, prompt: string, chatId: number | string, token: string, thread?: number): Promise<void> {
  const { enqueueBotPrompt } = await import("./bot-manager");
  try {
    const run = await enqueueBotPrompt(botId, prompt, { conversationId });
    relaying().add(run.id);
    void relayAnswer(run.id, botId, run.conversationId ?? conversationId, chatId, token, thread).finally(() => {
      // Kept a minute: the run's own end-of-run hook may come just after the reply.
      setTimeout(() => relaying().delete(run.id), 60_000).unref?.();
    });
  } catch (err) {
    // A bot's computer that cannot start (Docker off, its machine asleep) says why.
    await callApi(token, "sendMessage", {
      chat_id: chatId,
      ...(thread !== undefined ? { message_thread_id: thread } : {}),
      text: `⚠️ ${escapeHtml(err instanceof Error ? err.message : "Could not send the message")}`,
      parse_mode: "HTML",
    });
  }
}

async function relayAnswer(runId: string, botId: string, conversationId: string | null, chatId: number | string, token: string, fromThread?: number) {
  const own = await prisma.bot.findUnique({ where: { id: botId }, select: { projectId: true } });
  const standalone = own?.projectId === null;
  // What the answer is about: its topic is where it goes, where the chat has topics.
  const about: Active = conversationId ? { k: "conv", id: conversationId } : { k: standalone ? "bot" : "proj", id: botId };
  const topics = await topicsOn(token, chatId);
  const typingIn = await peekThread(token, chatId, about, fromThread);
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    // "typing…" lasts 5 s on the other side: refreshed while the run works.
    await callApi(token, "sendChatAction", { chat_id: chatId, action: "typing", ...(typingIn !== undefined ? { message_thread_id: typingIn } : {}) });
    const run = await prisma.botRun.findUnique({ where: { id: runId }, select: { id: true, status: true, result: true, error: true } });
    if (!run) return;
    if (run.status === "queued" || run.status === "running") continue;
    const tag = conversationId ? `\n\n#conv_${conversationId}` : standalone ? `\n\n#bot_${botId}` : `\n\n#ask_${botId}`;
    if (run.status === "completed") {
      const choices = parseChoices(run.result);
      const text = escapeHtml(clipReply(choices ? choices.body : (run.result ?? "(no reply)")));
      const keyboard = choices ? choiceButtons(run.id, choices.options) : [];
      // Already chatting with this one (or in its topic): nothing more to offer than a look.
      const here = await loadActive(chatId);
      if (conversationId) keyboard.push(followUpRow(`nx:v:${conversationId}`, `nx:m:${conversationId}`, topics || sameActive(here, { k: "conv", id: conversationId })));
      else if (standalone) keyboard.push(followUpRow(`nx:o:${botId}`, `nx:n:${botId}`, topics || sameActive(here, { k: "bot", id: botId })));
      await deliver(token, chatId, about, {
        text: `${text}${choices ? `\n\n<b>${escapeHtml(choices.question)}</b>` : ""}${tag}`,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
      }, fromThread);
    } else {
      const body = run.status === "canceled" ? "⏹ Stopped." : `❌ ${escapeHtml(run.error ?? "The run failed")}`;
      await deliver(token, chatId, about, { text: `${body}${tag}`, parse_mode: "HTML" }, fromThread);
    }
    return;
  }
}

/** Buttons under an answer: open it, and chat with it unless this chat already does. */
export function followUpRow(open: string, chat: string, alreadyChatting: boolean): Button[] {
  return alreadyChatting
    ? [{ text: "📂 Open", callback_data: open }]
    : [{ text: "📂 Open", callback_data: open }, { text: "💬 Chat here", callback_data: chat }];
}

/**
 * What the chat writes while it is talking to something: sent there with no
 * ack (the typing indicator and the answer are the feedback). A target that
 * went away — a conversation marked done, a deleted bot — is dropped, and the
 * user is told.
 */
export async function sendToActive(scope: ChatScope, active: Active, prompt: string, chatId: number | string, token: string, thread?: number): Promise<string> {
  const gone = async (why: string) => {
    // A topic stops talking to it; the chat's target, if that is what it was, goes.
    if (thread !== undefined) await unbindThread(chatId, thread);
    else await saveActive(chatId, null);
    return `${why} Pick another with /sessions.`;
  };
  if (active.k === "conv") {
    const conv = await prisma.botConversation.findUnique({ where: { id: active.id }, select: { id: true, botId: true, settledAt: true, bot: { select: { projectId: true } } } });
    if (!conv || !inScope(scope, conv.bot.projectId)) return gone("That conversation is gone.");
    if (conv.settledAt) return gone("That conversation is marked done.");
    await sendAndRelay(conv.botId, conv.id, prompt, chatId, token, thread);
    return "";
  }
  const bot = await prisma.bot.findUnique({ where: { id: active.id }, select: { id: true, kind: true, projectId: true } });
  if (!bot) return gone("That chat is gone.");
  if (active.k === "proj") {
    if (bot.kind !== "nexus" || !inScope(scope, bot.projectId)) return gone("That project is not reachable from this chat.");
  } else if (bot.projectId !== null || !botInScope(scope, bot.id)) {
    return gone("That bot is not reachable from this chat.");
  }
  await sendAndRelay(bot.id, null, prompt, chatId, token, thread);
  return "";
}

/** A reply to a #conv_ message: the text becomes that conversation's next message. */
export async function replyToConversation(scope: ChatScope, convId: string, prompt: string, chatId: number | string, token: string, thread?: number): Promise<string> {
  const conv = await prisma.botConversation.findUnique({
    where: { id: convId },
    select: { id: true, botId: true, settledAt: true, bot: { select: { projectId: true } } },
  });
  if (!conv) return "Conversation not found — it may have been deleted.";
  if (!inScope(scope, conv.bot.projectId)) return "That conversation belongs to another project's chat.";
  if (conv.settledAt) return "That conversation is marked done. Start a new one with /ask.";
  await sendAndRelay(conv.botId, conv.id, prompt, chatId, token, thread);
  return "💬 Sent — I'll answer here when it finishes.";
}

/** A reply to a #ask_ message: the text starts work in that project's open conversation. */
export async function replyToAsk(scope: ChatScope, botId: string, prompt: string, chatId: number | string, token: string, thread?: number): Promise<string> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true, kind: true, projectId: true, project: { select: { name: true } } } });
  if (!bot || bot.kind !== "nexus") return "Project not found.";
  if (!inScope(scope, bot.projectId)) return "That project belongs to another chat.";
  await sendAndRelay(bot.id, null, prompt, chatId, token, thread);
  return `💬 Sent to <code>${escapeHtml(bot.project?.name ?? "")}</code> — I'll answer here when it finishes.`;
}

/** A reply to a #bot_ message: the text goes to that bot. */
export async function replyToBot(scope: ChatScope, botId: string, prompt: string, chatId: number | string, token: string, thread?: number): Promise<string> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true, name: true, projectId: true } });
  if (!bot || bot.projectId !== null) return "Bot not found.";
  if (!botInScope(scope, bot.id)) return "That bot is only reachable from the main chat or its own group.";
  await sendAndRelay(bot.id, null, prompt, chatId, token, thread);
  return `💬 Sent to <b>${escapeHtml(bot.name)}</b> — I'll answer here when it finishes.`;
}

/** `/ask <project> <text>`: the project's open conversation. */
export async function askProject(scope: ChatScope, text: string, chatId: number | string, token: string, thread?: number): Promise<string> {
  const ask = parseAsk(text);
  if (!ask) return "Use /ask &lt;project&gt; &lt;what to do&gt; (quote a name with spaces), or just /ask to pick a project.";
  const bots = await prisma.bot.findMany({
    where: { kind: "nexus", projectId: projectOf(scope) },
    select: { id: true, project: { select: { name: true } } },
  });
  const wanted = ask.project.toLowerCase();
  const matches = bots.filter((b) => (b.project?.name ?? "").toLowerCase().includes(wanted));
  const exact = matches.filter((b) => (b.project?.name ?? "").toLowerCase() === wanted);
  const pick = exact.length === 1 ? exact : matches;
  if (pick.length === 0) return `No project matches “${escapeHtml(ask.project)}”.`;
  if (pick.length > 1) {
    return `“${escapeHtml(ask.project)}” matches ${pick.map((b) => `<code>${escapeHtml(b.project?.name ?? "")}</code>`).join(", ")} — be more specific.`;
  }
  return replyToAsk(scope, pick[0].id, ask.prompt, chatId, token, thread);
}
