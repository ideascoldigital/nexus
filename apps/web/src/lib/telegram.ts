// Telegram bot integration: task/sandbox notifications + remote control.
//
// Local-first friendly: a long-polling loop (getUpdates) instead of a webhook,
// so no public URL is needed. The bot token lives in Settings
// (telegram_bot_token), resolved workspace-aware like Slack's: a project's
// notifications prefer its workspace's token, the bare key is the fallback.
// The chat is resolved per project — SandboxConfig.telegramChatId first
// (e.g. one Telegram group per project), falling back to the
// telegram_chat_id setting. Everything no-ops when nothing is configured.
//
// Remote control works by replying on the phone:
//   - notifications carry a #task_<id> tag  -> replying sends a follow-up
//     (same branch, same PR, resumed Claude session)
//   - sandbox-ready messages carry #sandbox_<id> -> replying starts a new task
// Commands: /tasks, /sandboxes, /sessions, /ask, /help — scoped to the chat's project (the
// global chat sees every project). /start echoes the chat id so a new chat or
// group can be wired up by pasting it into Settings or the project's sandbox
// settings.

import fs from "fs";
import { inspect } from "util";
import path from "path";
import { prisma } from "@nexux/db";
import { findSetting, workspaceIdOfProject } from "@/lib/workspace";
import { LINK_PREFIX, codeFromStart, consumeLinkCode, linkChat } from "@/lib/telegram-link";

const API = "https://api.telegram.org";

export type TelegramUpdate = {
  update_id: number;
  message?: {
    message_id: number;
    text?: string;
    chat: { id: number };
    /** The topic it was written in (telegram-topics.ts), with is_topic_message. */
    message_thread_id?: number;
    is_topic_message?: boolean;
    reply_to_message?: { message_id: number; text?: string };
    from?: { id: number; is_bot?: boolean };
    /** The group became a supergroup (turning Topics on does it) and has this id now. */
    migrate_to_chat_id?: number;
    /** Someone made a topic (telegram-topics.ts). */
    forum_topic_created?: { name: string };
  };
  /** A tap on an inline button (approvals, telegram-approvals.ts). */
  callback_query?: {
    id: string;
    data?: string;
    message?: { message_id: number; text?: string; chat: { id: number }; message_thread_id?: number; is_topic_message?: boolean };
  };
};

/**
 * A chat's scope: null = the global chat, may act on every project; a Set =
 * the projects sharing this chat. One group per project turned out to be the
 * exception, not the rule — a team routes several related projects into one
 * group — and a map that kept only the last project made replies about the
 * others come back "belongs to another project's chat".
 */
export type ChatScope = Set<string> | null;

/** Chat routing table: chat id -> scope. */
type ChatRoutes = Map<string, ChatScope>;

/** Pure so the merge is testable: duplicate chat ids union their projects. */
export function buildChatRoutes(
  rows: Array<{ chatId: string | null | undefined; projectId: string }>,
  globalChatId: string | null,
): ChatRoutes {
  const routes: ChatRoutes = new Map();
  for (const r of rows) {
    const id = r.chatId?.trim();
    if (!id) continue;
    const scope = routes.get(id);
    if (scope) scope.add(r.projectId);
    else routes.set(id, new Set([r.projectId]));
  }
  // Global chat last so it wins over a project accidentally using the same id.
  const global = globalChatId?.trim();
  if (global) routes.set(global, null);
  return routes;
}

export async function getBotToken(
  workspaceId?: string | null,
): Promise<string | null> {
  return findSetting("telegram_bot_token", workspaceId);
}

// getMe result cache — the bot username backs the t.me deep links and only
// changes if the token does.
let botUsernameCache: { token: string; username: string | null } | null = null;

/** The bot's @username (no token leaves the server) — null if unconfigured. */
export async function getBotUsername(): Promise<string | null> {
  const token = await getBotToken();
  if (!token) return null;
  if (botUsernameCache?.token === token) return botUsernameCache.username;
  const me = (await callApi(token, "getMe", {})) as { username?: string } | null;
  const username = me?.username ?? null;
  botUsernameCache = { token, username };
  return username;
}

// Threaded Mode can be switched in @BotFather at any time: asked again after a minute.
let botTopicsCache: { token: string; at: number; on: boolean } | null = null;

/** Is the bot's Threaded Mode on (topics in the private chat, telegram-topics.ts)? */
export async function getBotTopics(): Promise<boolean> {
  const token = await getBotToken();
  if (!token) return false;
  if (botTopicsCache?.token === token && Date.now() - botTopicsCache.at < 60_000) return botTopicsCache.on;
  const me = (await callApi(token, "getMe", {})) as { has_topics_enabled?: boolean } | null;
  botTopicsCache = { token, at: Date.now(), on: me?.has_topics_enabled === true };
  return botTopicsCache.on;
}

/** Health-strip check: a bot token plus at least one routable chat. */
export async function isTelegramConfigured(): Promise<boolean> {
  const token = await getBotToken();
  if (!token) return false;
  if (await getGlobalChatId()) return true;
  const projectChat = await prisma.sandboxConfig.findFirst({
    where: { NOT: { telegramChatId: null } },
    select: { projectId: true },
  });
  return projectChat !== null;
}

export async function getGlobalChatId(
  workspaceId?: string | null,
): Promise<string | null> {
  return findSetting("telegram_chat_id", workspaceId);
}

/** The chat a project's notifications go to: its own chat, else the global one. */
async function resolveProjectChatId(
  projectId: string,
  workspaceId?: string | null,
): Promise<string | null> {
  const cfg = await prisma.sandboxConfig.findUnique({
    where: { projectId },
    select: { telegramChatId: true },
  });
  return cfg?.telegramChatId?.trim() || (await getGlobalChatId(workspaceId));
}

async function getChatRoutes(): Promise<ChatRoutes> {
  const configs = await prisma.sandboxConfig.findMany({
    where: { NOT: { telegramChatId: null } },
    select: { projectId: true, telegramChatId: true },
  });
  // A bot with a computer of its own and a group of its own: "bot:<id>" in the scope.
  const { botChatRows } = await import("./telegram-places");
  return buildChatRoutes(
    [...configs.map((c) => ({ chatId: c.telegramChatId, projectId: c.projectId })), ...(await botChatRows())],
    await getGlobalChatId(),
  );
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A bot token inside a URL or an error: `bot123456:ABC…` becomes `bot***`. */
export function redactToken(text: string): string {
  return text.replace(/bot\d+:[\w-]+/g, "bot***");
}

/** What the "/" menu of the chat offers (setMyCommands). */
export const BOT_COMMANDS = [
  { command: "sessions", description: "Your conversations — pick one and just write to it" },
  { command: "ask", description: "Start work in a project" },
  { command: "tasks", description: "Recent tasks" },
  { command: "sandboxes", description: "Sandboxes and apps — pause, stop, destroy" },
  { command: "help", description: "What this bot can do" },
];

export async function callApi(
  token: string,
  method: string,
  body: Record<string, unknown>,
): Promise<unknown | null> {
  return (await callApiRaw(token, method, body)).result;
}

/** callApi with Telegram's reason when it refuses ("message thread not found"…). */
export async function callApiRaw(
  token: string,
  method: string,
  body: Record<string, unknown>,
): Promise<{ result: unknown | null; error: string | null }> {
  try {
    const res = await fetch(`${API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as {
      ok: boolean;
      result?: unknown;
      error_code?: number;
      description?: string;
    };
    if (!json.ok) {
      // e.g. "chat not found" for a mistyped chat id — surface it, or a lost
      // notification is undiagnosable. Never log the token.
      console.error(
        `[telegram] ${method} failed${"chat_id" in body ? ` (chat ${body.chat_id})` : ""}: ${json.error_code ?? "?"} ${json.description ?? "unknown error"}`,
      );
      return { result: null, error: json.description ?? "unknown error" };
    }
    return { result: json.result ?? null, error: null };
  } catch (err) {
    // The error carries the request URL, and the URL carries the token.
    console.error(`[telegram] ${method} request failed: ${redactToken(inspect(err, { depth: 2 }))}`);
    return { result: null, error: "request failed" };
  }
}

/** Send an HTML-formatted message to one chat. No-op without a token. */
export async function sendTelegramMessage(
  html: string,
  chatId: string,
  token?: string | null,
  thread?: number,
): Promise<boolean> {
  const botToken = token ?? (await getBotToken());
  if (!botToken || !chatId) return false;
  const result = await callApi(botToken, "sendMessage", {
    chat_id: chatId,
    ...(thread !== undefined ? { message_thread_id: thread } : {}),
    text: html,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  });
  return result !== null;
}

/**
 * Send local image files to a chat as photos (album for 2+, max 10). Used to
 * push a task's collected screenshots to Telegram alongside the text
 * notification.
 */
export async function sendTelegramPhotos(
  chatId: string,
  files: string[],
  caption?: string,
  token?: string | null,
): Promise<boolean> {
  const botToken = token ?? (await getBotToken());
  if (!botToken || !chatId || files.length === 0) return false;
  const batch = files.slice(0, 10);
  try {
    const form = new FormData();
    form.append("chat_id", chatId);
    let method: string;
    if (batch.length === 1) {
      method = "sendPhoto";
      if (caption) form.append("caption", caption);
      form.append(
        "photo",
        new Blob([fs.readFileSync(batch[0])]),
        path.basename(batch[0]),
      );
    } else {
      method = "sendMediaGroup";
      form.append(
        "media",
        JSON.stringify(
          batch.map((f, i) => ({
            type: "photo",
            media: `attach://p${i}`,
            ...(i === 0 && caption ? { caption } : {}),
          })),
        ),
      );
      batch.forEach((f, i) =>
        form.append(`p${i}`, new Blob([fs.readFileSync(f)]), path.basename(f)),
      );
    }
    const res = await fetch(`${API}/bot${botToken}/${method}`, {
      method: "POST",
      body: form,
    });
    const json = (await res.json()) as { ok: boolean; description?: string };
    if (!json.ok) {
      console.error(
        `[telegram] ${method} failed (chat ${chatId}): ${json.description ?? "unknown error"}`,
      );
    }
    return json.ok;
  } catch (err) {
    console.error("[telegram] photo send failed:", err);
    return false;
  }
}

/** A task's collected screenshots (if any) as absolute local paths. */
async function taskScreenshotFiles(taskId: string): Promise<string[]> {
  // Lazy import: task-manager statically imports this module.
  const { taskScreenshotDir } = await import("./task-manager");
  const dir = taskScreenshotDir(taskId);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
    .sort()
    .map((f) => path.join(dir, f));
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

function formatDuration(ms: number | null | undefined): string {
  if (!ms) return "";
  const min = Math.floor(ms / 60_000);
  const sec = Math.round((ms % 60_000) / 1000);
  return min > 0 ? `${min}m ${sec}s` : `${sec}s`;
}

/** Notify the owning project's chat that a task finished (completed or error). */
export async function notifyTaskFinished(taskId: string): Promise<void> {
  const { telegramGate } = await import("./telegram-presence");
  const projectId = await prisma.sandboxTask
    .findUnique({ where: { id: taskId }, select: { sandbox: { select: { projectId: true } } } })
    .then((t) => t?.sandbox.projectId ?? null);
  if (!projectId) return;
  if (await (await import("./telegram-places")).isMuted({ k: "proj", id: projectId })) return;
  await telegramGate("info", `task:${taskId}`, () => sendTaskFinished(taskId), await workspaceIdOfProject(projectId));
}

async function sendTaskFinished(taskId: string): Promise<void> {
  const task = await prisma.sandboxTask.findUnique({
    where: { id: taskId },
    include: { sandbox: true, feature: true },
  });
  if (!task) return;
  if (task.sandbox.muteTelegram) return;
  const ws = await workspaceIdOfProject(task.sandbox.projectId);
  const chatId = await resolveProjectChatId(task.sandbox.projectId, ws);
  const token = await getBotToken(ws);
  if (!chatId || !token) return;

  const ok = task.status === "completed";
  const title = task.feature?.title ?? task.prompt.slice(0, 80);
  const lines = [
    `${ok ? "✅" : "❌"} <b>${escapeHtml(title)}</b>`,
    `Sandbox: <code>${escapeHtml(task.sandbox.name)}</code>`,
  ];
  if (!ok && task.error) lines.push(`Error: ${escapeHtml(task.error.slice(0, 300))}`);
  if (ok && task.result) {
    lines.push("", escapeHtml(task.result.slice(0, 500)));
  }
  const meta: string[] = [];
  const dur = formatDuration(task.durationMs);
  if (dur) meta.push(dur);
  if (task.costUsd) meta.push(`$${task.costUsd.toFixed(2)}`);
  if (meta.length) lines.push("", meta.join(" · "));
  if (task.prUrl) lines.push(`PR: ${task.prUrl}`);
  if (task.previewUrl) lines.push(`Preview: ${task.previewUrl}`);
  lines.push("", `↩️ Reply to continue this task. #task_${task.id}`);

  await sendTelegramMessage(lines.join("\n"), chatId, token);

  const shots = await taskScreenshotFiles(task.id).catch(() => []);
  if (shots.length > 0) {
    await sendTelegramPhotos(chatId, shots, `📸 ${title.slice(0, 200)}`, token);
  }
}

/**
 * Dev-console prompts: finished (💬), asking for direction (🙋), or failed
 * (⚠️). Respects the sandbox's Telegram mute so working from the UI doesn't
 * double-notify; replying to the message queues the next prompt.
 */
export async function notifyDevTask(taskId: string): Promise<void> {
  const { telegramGate } = await import("./telegram-presence");
  const t = await prisma.sandboxTask.findUnique({
    where: { id: taskId },
    select: { kind: true, phase: true, status: true, sandbox: { select: { projectId: true } } },
  });
  if (!t || t.kind !== "dev") return;
  if (await (await import("./telegram-places")).isMuted({ k: "proj", id: t.sandbox.projectId })) return;
  // A question waits for the user to leave the Mac; a plain answer is on screen already.
  const needs = t.status !== "completed" ? false : t.phase === "needs_input";
  await telegramGate(needs ? "needs" : "info", `dev:${taskId}`, () => sendDevTask(taskId, needs), await workspaceIdOfProject(t.sandbox.projectId));
}

async function sendDevTask(taskId: string, late: boolean): Promise<void> {
  const task = await prisma.sandboxTask.findUnique({
    where: { id: taskId },
    include: { sandbox: true },
  });
  if (!task || task.kind !== "dev") return;
  if (late) {
    // Held while the user was at the Mac: not if a newer prompt went to that sandbox since.
    const newer = await prisma.sandboxTask.findFirst({
      where: { sandboxId: task.sandboxId, kind: "dev", createdAt: { gt: task.createdAt } },
      select: { id: true },
    });
    if (newer) return;
  }
  if (task.sandbox.muteTelegram) return;
  const ws = await workspaceIdOfProject(task.sandbox.projectId);
  const chatId = await resolveProjectChatId(task.sandbox.projectId, ws);
  const token = await getBotToken(ws);
  if (!chatId || !token) return;

  const needsInput = task.phase === "needs_input";
  const ok = task.status === "completed";
  const icon = !ok ? "⚠️" : needsInput ? "🙋" : "💬";
  const lines = [
    `${icon} <b>${escapeHtml(task.prompt.slice(0, 80))}</b>`,
    `Dev sandbox: <code>${escapeHtml(task.sandbox.name)}</code>${needsInput ? " · needs your input" : ""}`,
  ];
  if (!ok && task.error) {
    lines.push(`Error: ${escapeHtml(task.error.slice(0, 300))}`);
  }
  if (ok && task.result) {
    lines.push("", escapeHtml(task.result.slice(0, 700)));
  }
  const meta: string[] = [];
  const dur = formatDuration(task.durationMs);
  if (dur) meta.push(dur);
  if (task.costUsd) meta.push(`$${task.costUsd.toFixed(2)}`);
  if (meta.length) lines.push("", meta.join(" · "));
  lines.push("", `↩️ Reply to send the next prompt. #task_${task.id}`);

  await sendTelegramMessage(lines.join("\n"), chatId, token);

  const shots = await taskScreenshotFiles(task.id).catch(() => []);
  if (shots.length > 0) {
    await sendTelegramPhotos(chatId, shots, `📸 ${task.prompt.slice(0, 200)}`, token);
  }
}

/** Notify the owning project's chat that a sandbox provisioned or failed. */
export async function notifySandboxStatus(sandboxId: string): Promise<void> {
  const { telegramGate } = await import("./telegram-presence");
  const projectId = await prisma.sandbox
    .findUnique({ where: { id: sandboxId }, select: { projectId: true } })
    .then((s) => s?.projectId ?? null);
  if (!projectId) return;
  if (await (await import("./telegram-places")).isMuted({ k: "proj", id: projectId })) return;
  await telegramGate("info", `sandbox:${sandboxId}`, () => sendSandboxStatus(sandboxId), await workspaceIdOfProject(projectId));
}

async function sendSandboxStatus(sandboxId: string): Promise<void> {
  const sandbox = await prisma.sandbox.findUnique({ where: { id: sandboxId } });
  if (!sandbox) return;
  if (sandbox.muteTelegram) return;
  const ws = await workspaceIdOfProject(sandbox.projectId);
  const chatId = await resolveProjectChatId(sandbox.projectId, ws);
  const token = await getBotToken(ws);
  if (!chatId || !token) return;

  if (sandbox.status === "running") {
    const lines = [
      `🚀 Sandbox <code>${escapeHtml(sandbox.name)}</code> is ready`,
      `${sandbox.size} @ ${sandbox.region}${sandbox.publicIp ? ` · ${sandbox.publicIp}` : ""}`,
      "",
      `↩️ Reply with a prompt to run a task on it. #sandbox_${sandbox.id}`,
    ];
    await sendTelegramMessage(lines.join("\n"), chatId, token);
  } else if (sandbox.status === "error") {
    await sendTelegramMessage(
      `❌ Sandbox <code>${escapeHtml(sandbox.name)}</code> failed to provision:\n${escapeHtml((sandbox.error ?? "unknown error").slice(0, 300))}`,
      chatId,
      token,
    );
  }
}

// ---------------------------------------------------------------------------
// Remote control (long-polling loop)
// ---------------------------------------------------------------------------

const TAG_TASK = /#task_([a-z0-9]+)/i;
const TAG_SANDBOX = /#sandbox_([a-z0-9]+)/i;

/**
 * scope null = the global chat: may act on every project. Shared with the
 * Slack socket — same tags, same routing; the return string is Telegram HTML
 * (the Slack side converts it to mrkdwn).
 */
export async function handleReply(
  scope: ChatScope,
  repliedText: string,
  prompt: string,
): Promise<string> {
  // Lazy imports: task-manager also imports this module for notifications.
  const { createTask } = await import("./task-manager");
  const { enqueueDevPrompt } = await import("./dev-console");

  const taskTag = repliedText.match(TAG_TASK);
  if (taskTag) {
    const parent = await prisma.sandboxTask.findUnique({
      where: { id: taskTag[1] },
      include: { sandbox: true },
    });
    if (!parent) return "Task not found — it may have been deleted.";
    if (scope && !scope.has(parent.sandbox.projectId)) {
      return "That task belongs to another project's chat.";
    }
    // Replying in a dev-console thread queues the next prompt on the same
    // continuous session — no follow-up/PR ceremony.
    if (parent.kind === "dev") {
      try {
        await enqueueDevPrompt(
          parent.sandbox.projectId,
          parent.sandboxId,
          prompt,
        );
        return `💬 Prompt queued on <code>${escapeHtml(parent.sandbox.name)}</code> — I'll message you when Claude answers.`;
      } catch (err) {
        return `⚠️ ${escapeHtml(err instanceof Error ? err.message : "Could not queue the prompt")}`;
      }
    }
    try {
      await createTask({
        projectId: parent.sandbox.projectId,
        sandboxId: parent.sandboxId,
        prompt,
        followUpOf: parent.id,
      });
      return `🔄 Follow-up started on <code>${escapeHtml(parent.sandbox.name)}</code> — I'll message you when it finishes.`;
    } catch (err) {
      return `⚠️ ${escapeHtml(err instanceof Error ? err.message : "Could not start the follow-up")}`;
    }
  }

  const sandboxTag = repliedText.match(TAG_SANDBOX);
  if (sandboxTag) {
    const sandbox = await prisma.sandbox.findUnique({
      where: { id: sandboxTag[1] },
    });
    if (!sandbox) return "Sandbox not found — it may have been destroyed.";
    if (scope && !scope.has(sandbox.projectId)) {
      return "That sandbox belongs to another project's chat.";
    }
    if (sandbox.dedicated) {
      try {
        await enqueueDevPrompt(sandbox.projectId, sandbox.id, prompt);
        return `💬 Prompt queued on dev sandbox <code>${escapeHtml(sandbox.name)}</code>.`;
      } catch (err) {
        return `⚠️ ${escapeHtml(err instanceof Error ? err.message : "Could not queue the prompt")}`;
      }
    }
    try {
      await createTask({
        projectId: sandbox.projectId,
        sandboxId: sandbox.id,
        prompt,
      });
      return `▶️ Task started on <code>${escapeHtml(sandbox.name)}</code> — I'll message you when it finishes.`;
    } catch (err) {
      return `⚠️ ${escapeHtml(err instanceof Error ? err.message : "Could not start the task")}`;
    }
  }

  return "Reply to a task or sandbox notification to act on it, or use /help.";
}

export async function handleCommand(
  scope: ChatScope,
  text: string,
): Promise<string> {
  if (text.startsWith("/tasks")) {
    const tasks = await prisma.sandboxTask.findMany({
      where: scope
        ? { sandbox: { projectId: { in: [...scope] } } }
        : undefined,
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { sandbox: true, feature: true },
    });
    if (tasks.length === 0) return "No tasks yet.";
    return tasks
      .map((t) => {
        const icon =
          t.status === "completed" ? "✅" : t.status === "error" ? "❌" : "⏳";
        const title = t.feature?.title ?? t.prompt.slice(0, 60);
        return `${icon} <b>${escapeHtml(title)}</b>\n<code>${escapeHtml(t.sandbox.name)}</code> · ${t.status} #task_${t.id}`;
      })
      .join("\n\n");
  }

  if (text.startsWith("/sandboxes")) {
    const sandboxes = await prisma.sandbox.findMany({
      where: {
        status: { notIn: ["destroyed"] },
        archived: false,
        ...(scope ? { projectId: { in: [...scope] } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    if (sandboxes.length === 0) return "No active sandboxes.";
    return sandboxes
      .map(
        (s) =>
          `${s.status === "running" ? "🟢" : "🟡"} <code>${escapeHtml(s.name)}</code> · ${s.status}${s.status === "running" ? ` #sandbox_${s.id}` : ""}`,
      )
      .join("\n");
  }

  const scopeNote = !scope
    ? "This chat sees every project."
    : scope.size === 1
      ? "This chat is scoped to one project."
      : `This chat is shared by ${scope.size} projects.`;
  return [
    "<b>Nexus bot</b>",
    "• Reply to a ✅/❌ task message → follow-up on that task",
    "• Reply to a 🚀 sandbox message → new task on that sandbox",
    "• /tasks — recent tasks (reply-able)",
    "• /sandboxes — sandboxes and apps, with buttons to pause, stop or destroy",
    "• /sessions — your conversations: tap one, \"Chat here\", then just write",
    "• /ask &lt;project&gt; &lt;text&gt; — start work in a project's chat",
    scopeNote,
  ].join("\n");
}

/**
 * A button on an approval message. Only the global chat may act: a project chat
 * can be a group, and approving what goes out under the user's name is theirs.
 */
async function handleCallback(
  token: string,
  routes: ChatRoutes,
  cb: NonNullable<TelegramUpdate["callback_query"]>,
) {
  const answer = (text: string) =>
    callApi(token, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: true });
  // Navigation buttons (sessions, ask, choices) work in a project's chat too,
  // inside its scope; only approvals are the global chat's.
  if (cb.data?.startsWith("nx:") && cb.message) {
    const chat = String(cb.message.chat.id);
    if (!routes.has(chat)) {
      await answer("This chat is not linked to Nexus.");
      return;
    }
    const { handleNavCallback } = await import("./telegram-sessions");
    await handleNavCallback(token, routes.get(chat) ?? null, cb);
    return;
  }
  const { parseTap, applyTap } = await import("./telegram-approvals");
  const tap = parseTap(cb.data);
  const msg = cb.message;
  if (!tap || !msg) {
    await answer("Botón no reconocido.");
    return;
  }
  const chatKey = String(msg.chat.id);
  if (!routes.has(chatKey) || routes.get(chatKey) !== null) {
    await answer("Solo el chat principal de Nexus puede aprobar.");
    return;
  }
  const out = await applyTap(tap);
  if (out.ok) await (await import("./telegram-verdict")).forgetOpen(chatKey, msg.message_id);
  // Take the buttons off, so a second tap on the same card cannot happen.
  if (out.ok) {
    await callApi(token, "editMessageText", {
      chat_id: msg.chat.id,
      message_id: msg.message_id,
      text: `${(msg.text ?? "").slice(0, 3500)}\n\n${out.done}`,
      reply_markup: { inline_keyboard: [] },
    });
    await callApi(token, "answerCallbackQuery", { callback_query_id: cb.id, text: out.done });
  } else {
    await answer(out.done);
  }
}

/**
 * A bare "sí" / "no" in the main chat settles the approval card it replies to, or
 * the newest one still open. True when it did (the text is not for anyone else).
 */
async function answerWithWord(
  token: string,
  msg: NonNullable<TelegramUpdate["message"]>,
  text: string,
  thread: number | undefined,
  replyTo: number | undefined,
): Promise<boolean> {
  const { verdictOf, openFor, forgetOpen } = await import("./telegram-verdict");
  const verdict = verdictOf(text);
  if (!verdict) return false;
  const chatKey = String(msg.chat.id);
  const { pick, others } = await openFor(chatKey, replyTo, thread);
  if (!pick) return false;
  const { parseTap, applyTap } = await import("./telegram-approvals");
  const tap = parseTap(verdict === "yes" ? pick.y : pick.n);
  if (!tap) return false;
  const out = await applyTap(tap);
  if (out.ok) {
    await forgetOpen(chatKey, pick.m);
    // The card's buttons are no longer good.
    await callApi(token, "editMessageReplyMarkup", { chat_id: msg.chat.id, message_id: pick.m, reply_markup: { inline_keyboard: [] } });
  }
  const more = out.ok && others > 0 ? `\n${others} más esperan tu OK — responde otra vez para la siguiente.` : "";
  await callApi(token, "sendMessage", {
    chat_id: msg.chat.id,
    ...(thread !== undefined ? { message_thread_id: thread } : {}),
    text: `${out.done} · <b>${escapeHtml(pick.label)}</b>${more}`,
    parse_mode: "HTML",
    reply_parameters: { message_id: pick.m, allow_sending_without_reply: true },
  });
  return true;
}

/** A chat that belongs to exactly one project chat or one bot: that one. */
async function onlyTarget(scope: ChatScope): Promise<{ k: "proj" | "bot"; id: string } | null> {
  if (!scope || scope.size !== 1) return null;
  const [entry] = [...scope];
  if (entry.startsWith("bot:")) return { k: "bot", id: entry.slice(4) };
  const bot = await prisma.bot.findFirst({ where: { projectId: entry, kind: "nexus" }, select: { id: true } });
  return bot ? { k: "proj", id: bot.id } : null;
}

/**
 * The person made a topic in a group of one project: it is a new conversation,
 * named like the topic. In a bot's group it talks to that bot. Elsewhere it waits
 * until something is picked in it.
 */
async function topicMadeByUser(scope: ChatScope, chatId: number, thread: number, name: string): Promise<void> {
  const topics = await import("./telegram-topics");
  if (await topics.targetOfThread(chatId, thread)) return;
  const only = await onlyTarget(scope);
  if (!only) return;
  if (only.k === "bot") {
    await topics.bindThread(chatId, thread, only);
    return;
  }
  const { createConversation } = await import("@/services/bot-conversations");
  const conv = await createConversation(only.id, { title: name });
  await topics.bindThread(chatId, thread, { k: "conv", id: conv.id });
}

/** "/start grp_<code>" in a group: it becomes that chat's or bot's, and says so. */
async function linkGroupFrom(token: string, chatId: number, code: string | null): Promise<void> {
  const places = await import("./telegram-places");
  const place = code ? await places.consumeGroupCode(code) : null;
  const name = place ? await places.placeName(place) : null;
  if (!place || !name) {
    await callApi(token, "sendMessage", {
      chat_id: chatId,
      text: "That link expired or was already used. In Nexus, open the chat's settings and tap <b>Add to a group</b> again.",
      parse_mode: "HTML",
    });
    return;
  }
  await places.setGroup(place, String(chatId));
  const chat = (await callApi(token, "getChat", { chat_id: chatId })) as { is_forum?: boolean } | null;
  const who = place.k === "bot" ? `🤖 <b>${escapeHtml(name)}</b>` : `<b>${escapeHtml(name)}</b>`;
  await callApi(token, "sendMessage", {
    chat_id: chatId,
    text: [
      `✅ This group is now ${who}'s. Its notices come here, and what you write here goes to it.`,
      "",
      chat?.is_forum
        ? "Topics are on: each conversation gets its own topic, and a topic you make is a new conversation."
        : "Tip: turn on <b>Topics</b> in the group's settings, and each conversation gets a topic of its own.",
    ].join("\n"),
    parse_mode: "HTML",
  });
}

export async function handleUpdate(
  token: string,
  routes: ChatRoutes,
  update: TelegramUpdate,
) {
  if (update.callback_query) {
    const from = update.callback_query.message?.chat.id;
    if (from !== undefined && routes.has(String(from))) (await import("./telegram-presence")).noteTelegramActivity();
    await handleCallback(token, routes, update.callback_query);
    return;
  }
  const msg = update.message;
  if (msg?.migrate_to_chat_id && routes.has(String(msg.chat.id))) {
    // Topics turned on: the group has a new id, and everything saved goes with it.
    await (await import("./telegram-places")).migrateChat(msg.chat.id, msg.migrate_to_chat_id);
    return;
  }
  if (msg?.forum_topic_created && !msg.from?.is_bot && routes.has(String(msg.chat.id)) && msg.message_thread_id) {
    await topicMadeByUser(routes.get(String(msg.chat.id)) ?? null, msg.chat.id, msg.message_thread_id, msg.forum_topic_created.name);
    return;
  }
  const text = msg?.text?.trim();
  if (!msg || !text) return;

  const chatKey = String(msg.chat.id);
  // Writing in Telegram is a sign of being away from the Mac (telegram-presence).
  if (routes.has(chatKey)) (await import("./telegram-presence")).noteTelegramActivity();

  // "Add to a group" in a chat's settings: the one-use t.me/<bot>?startgroup=grp_<code>
  // link makes Telegram add the bot to a (possibly brand-new) group and post
  // "/start grp_<code>" there — that group becomes the chat's (telegram-places.ts).
  const start = text.match(/^\/start(?:@\S+)?(?:\s+(\S+))?/);
  const places = await import("./telegram-places");
  if (start?.[1]?.startsWith(places.GROUP_PREFIX)) {
    await linkGroupFrom(token, msg.chat.id, places.groupCodeFromStart(start[1]));
    return;
  }
  // "Link Telegram" in Settings: its one-use code makes this chat the main one.
  const linkCode = codeFromStart(start?.[1]);
  if (start?.[1]?.startsWith(LINK_PREFIX)) {
    if (linkCode && (await consumeLinkCode(linkCode))) {
      await linkChat(msg.chat.id);
      await callApi(token, "sendMessage", {
        chat_id: msg.chat.id,
        text: "✅ <b>Linked.</b> This chat is now Nexus's main Telegram chat: it sees every project, and Nexus's notices come here.",
        parse_mode: "HTML",
      });
      const nav = await import("./telegram-sessions");
      await nav.sendView(token, chatKey, await nav.homeFor(null, chatKey, token));
    } else {
      await callApi(token, "sendMessage", {
        chat_id: msg.chat.id,
        text: "That link expired or was already used. In Nexus, open Settings → Telegram and tap <b>Link Telegram</b> for a new one.",
        parse_mode: "HTML",
      });
    }
    return;
  }

  if (!routes.has(chatKey)) {
    // Unknown chat: a command gets the id needed to wire it up (global
    // Settings or a project's sandbox settings); anything else is ignored —
    // unknown chats get no data and no control. Answering every command, not
    // only /start, is what tells a user whose chat is not linked yet why the
    // bot seems silent.
    if (start || text.startsWith("/")) {
      await callApi(token, "sendMessage", {
        chat_id: msg.chat.id,
        text: `This chat is not linked to Nexus yet. In Nexus, open Settings → Telegram and tap <b>Link Telegram</b>, then tap Start here. (By hand: its id is <code>${msg.chat.id}</code> — save it as the Telegram Chat ID in Nexus Settings, or in a project's sandbox settings.)`,
        parse_mode: "HTML",
      });
    }
    return;
  }

  const scope = routes.get(chatKey) ?? null;
  // In a topic, Telegram makes every message a reply to the topic's first one:
  // that is not a reply to anything.
  const thread = msg.is_topic_message ? msg.message_thread_id : undefined;
  const repliedTo = msg.reply_to_message && msg.reply_to_message.message_id !== thread ? msg.reply_to_message : undefined;
  // "sí" / "no" settles a card waiting for the user's OK — the way to answer from a
  // notification that cannot show buttons (a watch). The main chat only.
  if (scope === null && routes.has(chatKey) && (await answerWithWord(token, msg, text, thread, repliedTo?.message_id))) return;
  const sessions = await import("./telegram-sessions");
  const replied = repliedTo?.text;
  const convTag = replied?.match(sessions.TAG_CONV);
  const askTag = replied?.match(sessions.TAG_ASK);
  const botTag = replied?.match(sessions.TAG_BOT);
  let reply: string;
  // A topic is its conversation (telegram-topics.ts): plain text in it goes there.
  const topicTarget = thread !== undefined && !text.startsWith("/") ? await (await import("./telegram-topics")).targetOfThread(chatKey, thread) : null;
  if (convTag) reply = await sessions.replyToConversation(scope, convTag[1], text, chatKey, token, thread);
  else if (askTag) reply = await sessions.replyToAsk(scope, askTag[1], text, chatKey, token, thread);
  else if (botTag) reply = await sessions.replyToBot(scope, botTag[1], text, chatKey, token, thread);
  else if (replied && !topicTarget) reply = await handleReply(scope, replied, text);
  else if (topicTarget) reply = await sessions.sendToActive(scope, topicTarget, text, chatKey, token, thread);
  else if (/^\/sessions\b/.test(text)) {
    await sessions.sendView(token, chatKey, await sessions.sessionsView(scope), thread);
    return;
  } else if (/^\/ask\b/.test(text)) {
    if (!sessions.parseAsk(text)) {
      await sessions.sendView(token, chatKey, await sessions.projectsView(scope), thread);
      return;
    }
    reply = await sessions.askProject(scope, text, chatKey, token, thread);
  } else if (/^\/sandboxes\b/.test(text)) {
    const { controlsView } = await import("./telegram-controls");
    await sessions.sendView(token, chatKey, await controlsView(scope), thread);
    return;
  } else if (/^\/tasks\b/.test(text)) reply = await handleCommand(scope, text);
  else {
    // Plain text while talking to a conversation, project or bot: it goes there.
    const { loadActive } = await import("./telegram-active");
    const active = text.startsWith("/") || thread !== undefined ? null : await loadActive(chatKey);
    // A group of one project or one bot: what is written in it is for that one.
    const only = text.startsWith("/") ? null : await onlyTarget(scope);
    if (active) reply = await sessions.sendToActive(scope, active, text, chatKey, token);
    else if (only) reply = await sessions.sendToActive(scope, only, text, chatKey, token, thread);
    else {
      // /start, /help and anything else: the home, with its buttons.
      await sessions.sendView(token, chatKey, await sessions.homeFor(scope, chatKey, token, thread), thread);
      return;
    }
  }
  // Nothing to say back (the answer comes by itself): a message that was sent.
  if (reply) await sendTelegramMessage(reply, chatKey, token, thread);
}

// Survives dev-mode hot reloads like the prisma/stack-runner globals.
const globalForTelegram = globalThis as unknown as {
  nexuxTelegramPoller: { running: boolean } | undefined;
};

export function startTelegramPoller(): void {
  if (globalForTelegram.nexuxTelegramPoller?.running) return;
  const state = { running: true };
  globalForTelegram.nexuxTelegramPoller = state;

  void (async () => {
    let offset: number | undefined;
    let announced = false;
    let commandsFor: string | null = null;
    while (state.running) {
      try {
        const token = await getBotToken();
        if (!token) {
          announced = false;
          await sleep(30_000);
          continue;
        }
        if (!announced) {
          console.log("[telegram] poller active");
          announced = true;
        }
        // The "/" menu: without it the chat shows no options. Again if the
        // token changes (another bot).
        if (commandsFor !== token) {
          commandsFor = token;
          await callApi(token, "setMyCommands", { commands: BOT_COMMANDS });
          // The button left of the message box opens that menu.
          await callApi(token, "setChatMenuButton", { menu_button: { type: "commands" } });
        }
        if (offset === undefined) {
          // Skip the backlog on boot so restarts don't replay old commands.
          const last = (await callApi(token, "getUpdates", {
            offset: -1,
            timeout: 0,
          })) as TelegramUpdate[] | null;
          offset = last?.length ? last[last.length - 1].update_id + 1 : 0;
        }
        const updates = (await callApi(token, "getUpdates", {
          offset,
          timeout: 50,
          allowed_updates: ["message", "callback_query"],
        })) as TelegramUpdate[] | null;
        if (!updates) {
          await sleep(5_000);
          continue;
        }
        if (updates.length > 0) {
          for (const update of updates) {
            offset = update.update_id + 1;
            // Per update: a chat linked by an earlier one in this batch counts.
            await handleUpdate(token, await getChatRoutes(), update);
          }
        }
      } catch (err) {
        console.error("[telegram] poller error:", err);
        await sleep(10_000);
      }
    }
  })();
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
