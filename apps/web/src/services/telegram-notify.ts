/**
 * A bot or project chat's run just ended: tell the user in Telegram when it
 * failed, asks them something or took a while — what they would otherwise only
 * learn by opening the app. Goes to the main chat and to the project's own
 * chat, never twice to one; never for a run asked from Telegram (its answer is
 * already on its way there), and never while the user is looking at that chat
 * (the caller, announceRun, checks that). Never throws into a run's own flow.
 */

import { prisma } from "@nexux/db";

import { callApi, getBotToken, getGlobalChatId } from "@/lib/telegram";
import { loadActive, sameActive, type Active } from "@/lib/telegram-active";
import { earnsNotice, noticeFor } from "@/lib/telegram-run-notice";
import { relaying } from "@/lib/telegram-sessions";
import { workspaceIdOfProject } from "@/lib/workspace";

export async function telegramForRun(runId: string): Promise<void> {
  try {
    if (relaying().has(runId)) return;
    const run = await prisma.botRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        status: true,
        needsInput: true,
        result: true,
        error: true,
        durationMs: true,
        botId: true,
        conversationId: true,
        conversation: { select: { title: true } },
        bot: { select: { name: true, projectId: true, project: { select: { name: true } } } },
      },
    });
    if (!run || !earnsNotice(run)) return;
    const projectId = run.bot.projectId;
    const ws = projectId ? await workspaceIdOfProject(projectId) : null;
    const token = await getBotToken(ws);
    if (!token) return;

    const chats = new Set<string>();
    const global = await getGlobalChatId(ws);
    if (global) chats.add(global.trim());
    if (projectId) {
      const cfg = await prisma.sandboxConfig.findUnique({ where: { projectId }, select: { telegramChatId: true } });
      if (cfg?.telegramChatId?.trim()) chats.add(cfg.telegramChatId.trim());
    }
    const target: Active = run.conversationId
      ? { k: "conv", id: run.conversationId }
      : { k: projectId ? "proj" : "bot", id: run.botId };
    for (const chat of chats) {
      const here = sameActive(await loadActive(chat), target);
      const view = noticeFor(
        {
          id: run.id,
          status: run.status,
          needsInput: run.needsInput,
          result: run.result,
          error: run.error,
          durationMs: run.durationMs,
          botId: run.botId,
          conversationId: run.conversationId,
          botName: run.bot.name,
          projectName: run.bot.project?.name ?? null,
          title: run.conversation?.title ?? null,
          standalone: projectId === null,
        },
        here,
      );
      await callApi(token, "sendMessage", {
        chat_id: chat,
        text: view.text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: view.keyboard },
      });
    }
  } catch (err) {
    console.warn("[telegram] run notice failed:", err instanceof Error ? err.message : err);
  }
}
