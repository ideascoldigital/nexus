/**
 * A bot or project chat's run just ended: tell the user in Telegram when it
 * failed, asks them something or took a while — what they would otherwise only
 * learn by opening the app. Goes to the main chat and to the project's own
 * chat, never twice to one; never for a run asked from Telegram (its answer is
 * already on its way there), and never while the user is looking at that chat
 * (the caller, announceRun, checks that). Never throws into a run's own flow.
 */

import { prisma } from "@nexux/db";

import { getBotToken, getGlobalChatId } from "@/lib/telegram";
import { loadActive, sameActive, type Active } from "@/lib/telegram-active";
import { earnsNotice, noticeFor } from "@/lib/telegram-run-notice";
import { telegramGate } from "@/lib/telegram-presence";
import { relaying } from "@/lib/telegram-sessions";
import { groupOf, isMuted, type Place } from "@/lib/telegram-places";
import { deliver, topicsOn } from "@/lib/telegram-topics";
import { workspaceIdOfProject } from "@/lib/workspace";

export async function telegramForRun(runId: string): Promise<void> {
  try {
    if (relaying().has(runId)) return;
    const head = await prisma.botRun.findUnique({
      where: { id: runId },
      select: { status: true, needsInput: true, durationMs: true, bot: { select: { projectId: true } } },
    });
    if (!head || !earnsNotice(head)) return;
    const ws = head.bot.projectId ? await workspaceIdOfProject(head.bot.projectId) : null;
    // At the Mac: a question waits until the user leaves; the rest Nexus already shows.
    const needs = head.status === "completed" && head.needsInput;
    await telegramGate(needs ? "needs" : "info", `run:${runId}`, () => sendRunNotice(runId, needs), ws);
  } catch (err) {
    console.warn("[telegram] run notice failed:", err instanceof Error ? err.message : err);
  }
}

/** `late`: it was held while the user was at the Mac — only if it is still the latest and still asks. */
async function sendRunNotice(runId: string, late: boolean): Promise<void> {
  try {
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
    if (late && (await answeredSince(run))) return;
    const projectId = run.bot.projectId;
    const ws = projectId ? await workspaceIdOfProject(projectId) : null;
    const token = await getBotToken(ws);
    if (!token) return;

    // Muted in its settings: no notices for it (approvals still come, telegram-approvals.ts).
    const place: Place = projectId ? { k: "proj", id: projectId } : { k: "bot", id: run.botId };
    if (await isMuted(place)) return;
    const chats = new Set<string>();
    const global = await getGlobalChatId(ws);
    if (global) chats.add(global.trim());
    // Its own group (a project's chat, or a bot with a computer of its own).
    const group = await groupOf(place);
    if (group) chats.add(group);
    const target: Active = run.conversationId
      ? { k: "conv", id: run.conversationId }
      : { k: projectId ? "proj" : "bot", id: run.botId };
    for (const chat of chats) {
      // In its own topic, or the chat already talks to it: no "Chat here" to offer.
      const here = (await topicsOn(token, chat)) || sameActive(await loadActive(chat), target);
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
      await deliver(token, chat, target, {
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

/** A newer run in the same conversation (or of the same bot, outside one): the question was answered. */
async function answeredSince(run: { id: string; botId: string; conversationId: string | null }): Promise<boolean> {
  const me = await prisma.botRun.findUnique({ where: { id: run.id }, select: { createdAt: true, needsInput: true } });
  if (!me?.needsInput) return true;
  const newer = await prisma.botRun.findFirst({
    where: { botId: run.botId, conversationId: run.conversationId, createdAt: { gt: me.createdAt } },
    select: { id: true },
  });
  return newer !== null;
}
