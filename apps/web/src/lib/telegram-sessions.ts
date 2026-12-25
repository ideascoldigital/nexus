// Talk to the project chats ("sessions") from Telegram, with buttons.
//
//   /start, /help     a home with four buttons: Sessions, Ask, Tasks, Sandboxes
//   /sessions         one button per conversation — and, in the global chat, per bot
//                     with a computer of its own; a tap opens its detail: state,
//                     the last reply, the choices it offers as buttons, and
//                     Message / Refresh / Back
//   /ask              a button per project; a tap asks what to do (a forced reply)
//   /ask <project> <text>   the same in one line
//   reply to a message tagged #conv_<id>, #ask_<botId> or #bot_<botId>   queues it there
//
// The answer of a message comes back to the chat when it is in. If it ends with
// a ```choices block, its options arrive as buttons, and a tap sends that
// option as the next message. Same scope rule as the other commands: scope null
// (the global chat) sees every project, a project chat only its own.

import { prisma } from "@nexux/db";

import { parseChoices } from "./bot-choices";
import { callApi, escapeHtml, handleCommand, type ChatScope } from "./telegram";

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
  | { to: "choice"; id: string; index: number };

const NAV = /^nx:([a-z])(?::([A-Za-z0-9]+))?(?::(\d{1,2}))?$/;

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
    case "c": return id && n !== undefined ? { to: "choice", id, index: Number(n) } : null;
    default: return null;
  }
}

const HOME_BUTTON: Button = { text: "🏠 Home", callback_data: "nx:h" };

export function choiceButtons(runId: string, options: string[]): Button[][] {
  return options.map((o, i) => [{ text: o.length > 40 ? `${o.slice(0, 39)}…` : o, callback_data: `nx:c:${runId}:${i}` }]);
}

// --- Views ----------------------------------------------------------------

export function homeView(scope: ChatScope): View {
  const note = !scope
    ? "This chat sees every project."
    : scope.size === 1
      ? "This chat is linked to one project — to see them all, save its id as the global Telegram Chat ID in Nexus Settings."
      : `This chat is shared by ${scope.size} projects.`;
  return {
    text: [
      "<b>Nexus</b> — what do you want to do?",
      "",
      "💬 <b>Sessions</b> — your project conversations and bots, and write to them",
      "✍️ <b>Ask</b> — start work in a project",
      "📋 <b>Tasks</b> and 🖥 <b>Sandboxes</b> — what ran, what is on",
      "",
      `<i>${escapeHtml(note)}</i>`,
    ].join("\n"),
    keyboard: [
      [{ text: "💬 Sessions", callback_data: "nx:s" }, { text: "✍️ Ask", callback_data: "nx:p" }],
      [{ text: "📋 Tasks", callback_data: "nx:t" }, { text: "🖥 Sandboxes", callback_data: "nx:b" }],
    ],
  };
}

const projectOf = (scope: ChatScope) => (scope ? { in: [...scope] } : { not: null });

const BOT_LIMIT = 6;

/** Bots with a computer of their own that spoke most recently (the global chat only). */
async function recentBots(scope: ChatScope) {
  if (scope) return [];
  const bots = await prisma.bot.findMany({
    where: { projectId: null },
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

export async function detailView(scope: ChatScope, convId: string): Promise<View | null> {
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
      { text: "💬 Message", callback_data: `nx:m:${conv.id}` },
      { text: "🔄 Refresh", callback_data: `nx:v:${conv.id}` },
    ],
    [{ text: "⬅ Sessions", callback_data: "nx:s" }, HOME_BUTTON],
  ];
  return { text: lines.join("\n"), keyboard };
}

/** A bot with a computer of its own: its last run, and how to write to it. */
export async function botDetailView(scope: ChatScope, botId: string): Promise<View | null> {
  const bot = await prisma.bot.findUnique({
    where: { id: botId },
    select: {
      name: true,
      role: true,
      projectId: true,
      runs: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, needsInput: true, result: true, error: true } },
    },
  });
  if (!bot || bot.projectId !== null || !inScope(scope, null)) return null;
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
      { text: "💬 Message", callback_data: `nx:n:${botId}` },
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

export async function sendView(token: string, chatId: number | string, view: View): Promise<void> {
  await callApi(token, "sendMessage", {
    chat_id: chatId,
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

type Callback = {
  id: string;
  data?: string;
  message?: { message_id: number; text?: string; chat: { id: number } };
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
  switch (nav.to) {
    case "home":
      await editView(token, msg, homeView(scope));
      break;
    case "sessions":
      await editView(token, msg, await sessionsView(scope));
      break;
    case "projects":
      await editView(token, msg, await projectsView(scope));
      break;
    case "tasks":
    case "sandboxes": {
      const text = await handleCommand(scope, nav.to === "tasks" ? "/tasks" : "/sandboxes");
      await editView(token, msg, { text, keyboard: [[HOME_BUTTON]] });
      break;
    }
    case "view": {
      const view = await detailView(scope, nav.id);
      if (!view) return void (await answer("Conversation not found."));
      await editView(token, msg, view);
      break;
    }
    case "bot": {
      const view = await botDetailView(scope, nav.id);
      if (!view) return void (await answer("Bot not found."));
      await editView(token, msg, view);
      break;
    }
    case "messageBot": {
      const bot = await prisma.bot.findUnique({ where: { id: nav.id }, select: { id: true, name: true, projectId: true } });
      if (!bot || bot.projectId !== null || !inScope(scope, null)) return void (await answer("Bot not found."));
      await forcedReply(token, msg.chat.id, `💬 Message for <b>${escapeHtml(bot.name)}</b> — write it as your reply.\n\n#bot_${bot.id}`);
      break;
    }
    case "message": {
      const conv = await prisma.botConversation.findUnique({
        where: { id: nav.id },
        select: { id: true, title: true, settledAt: true, bot: { select: { projectId: true } } },
      });
      if (!conv || !inScope(scope, conv.bot.projectId)) return void (await answer("Conversation not found."));
      if (conv.settledAt) return void (await answer("That conversation is marked done."));
      await forcedReply(token, msg.chat.id, `💬 Message for <b>${escapeHtml(conv.title ?? "Untitled")}</b> — write it as your reply.\n\n#conv_${conv.id}`);
      break;
    }
    case "ask": {
      const bot = await prisma.bot.findUnique({ where: { id: nav.id }, select: { id: true, kind: true, projectId: true, project: { select: { name: true } } } });
      if (!bot || bot.kind !== "nexus" || !inScope(scope, bot.projectId)) return void (await answer("Project not found."));
      await forcedReply(token, msg.chat.id, `✍️ What should I do in <b>${escapeHtml(bot.project?.name ?? "")}</b>? Write it as your reply.\n\n#ask_${bot.id}`);
      break;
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
      await sendAndRelay(run.botId, run.conversationId, option, msg.chat.id, token);
      break;
    }
  }
  await answer();
}

async function forcedReply(token: string, chatId: number, html: string): Promise<void> {
  await callApi(token, "sendMessage", {
    chat_id: chatId,
    text: html,
    parse_mode: "HTML",
    reply_markup: { force_reply: true, input_field_placeholder: "Write your message…" },
  });
}

// --- Messages into a conversation -----------------------------------------

/**
 * Queue a message — in a project's conversation, a project's open one, or a bot
 * with a computer of its own (booted if it has none up) — and send its answer to
 * the chat when it is in.
 */
async function sendAndRelay(botId: string, conversationId: string | null, prompt: string, chatId: number | string, token: string): Promise<void> {
  const { enqueueBotPrompt } = await import("./bot-manager");
  try {
    const run = await enqueueBotPrompt(botId, prompt, { conversationId });
    void relayAnswer(run.id, botId, run.conversationId ?? conversationId, chatId, token);
  } catch (err) {
    // A bot's computer that cannot start (Docker off, its machine asleep) says why.
    await callApi(token, "sendMessage", {
      chat_id: chatId,
      text: `⚠️ ${escapeHtml(err instanceof Error ? err.message : "Could not send the message")}`,
      parse_mode: "HTML",
    });
  }
}

async function relayAnswer(runId: string, botId: string, conversationId: string | null, chatId: number | string, token: string) {
  const own = await prisma.bot.findUnique({ where: { id: botId }, select: { projectId: true } });
  const standalone = own?.projectId === null;
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    // "typing…" lasts 5 s on the other side: refreshed while the run works.
    await callApi(token, "sendChatAction", { chat_id: chatId, action: "typing" });
    const run = await prisma.botRun.findUnique({ where: { id: runId }, select: { id: true, status: true, result: true, error: true } });
    if (!run) return;
    if (run.status === "queued" || run.status === "running") continue;
    const tag = conversationId ? `\n\n#conv_${conversationId}` : standalone ? `\n\n#bot_${botId}` : `\n\n#ask_${botId}`;
    if (run.status === "completed") {
      const choices = parseChoices(run.result);
      const text = escapeHtml(clipReply(choices ? choices.body : (run.result ?? "(no reply)")));
      const keyboard = choices ? choiceButtons(run.id, choices.options) : [];
      if (conversationId) keyboard.push([{ text: "📂 Open", callback_data: `nx:v:${conversationId}` }, { text: "💬 Message", callback_data: `nx:m:${conversationId}` }]);
      else if (standalone) keyboard.push([{ text: "📂 Open", callback_data: `nx:o:${botId}` }, { text: "💬 Message", callback_data: `nx:n:${botId}` }]);
      await callApi(token, "sendMessage", {
        chat_id: chatId,
        text: `${text}${choices ? `\n\n<b>${escapeHtml(choices.question)}</b>` : ""}${tag}`,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
      });
    } else {
      const body = run.status === "canceled" ? "⏹ Stopped." : `❌ ${escapeHtml(run.error ?? "The run failed")}`;
      await callApi(token, "sendMessage", { chat_id: chatId, text: `${body}${tag}`, parse_mode: "HTML" });
    }
    return;
  }
}

/** A reply to a #conv_ message: the text becomes that conversation's next message. */
export async function replyToConversation(scope: ChatScope, convId: string, prompt: string, chatId: number | string, token: string): Promise<string> {
  const conv = await prisma.botConversation.findUnique({
    where: { id: convId },
    select: { id: true, botId: true, settledAt: true, bot: { select: { projectId: true } } },
  });
  if (!conv) return "Conversation not found — it may have been deleted.";
  if (!inScope(scope, conv.bot.projectId)) return "That conversation belongs to another project's chat.";
  if (conv.settledAt) return "That conversation is marked done. Start a new one with /ask.";
  await sendAndRelay(conv.botId, conv.id, prompt, chatId, token);
  return "💬 Sent — I'll answer here when it finishes.";
}

/** A reply to a #ask_ message: the text starts work in that project's open conversation. */
export async function replyToAsk(scope: ChatScope, botId: string, prompt: string, chatId: number | string, token: string): Promise<string> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true, kind: true, projectId: true, project: { select: { name: true } } } });
  if (!bot || bot.kind !== "nexus") return "Project not found.";
  if (!inScope(scope, bot.projectId)) return "That project belongs to another chat.";
  await sendAndRelay(bot.id, null, prompt, chatId, token);
  return `💬 Sent to <code>${escapeHtml(bot.project?.name ?? "")}</code> — I'll answer here when it finishes.`;
}

/** A reply to a #bot_ message: the text goes to that bot. */
export async function replyToBot(scope: ChatScope, botId: string, prompt: string, chatId: number | string, token: string): Promise<string> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true, name: true, projectId: true } });
  if (!bot || bot.projectId !== null) return "Bot not found.";
  if (!inScope(scope, null)) return "Bots are only reachable from the main chat.";
  await sendAndRelay(bot.id, null, prompt, chatId, token);
  return `💬 Sent to <b>${escapeHtml(bot.name)}</b> — I'll answer here when it finishes.`;
}

/** `/ask <project> <text>`: the project's open conversation. */
export async function askProject(scope: ChatScope, text: string, chatId: number | string, token: string): Promise<string> {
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
  return replyToAsk(scope, pick[0].id, ask.prompt, chatId, token);
}
