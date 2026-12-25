import { prisma } from "@nexux/db";
import { NextResponse } from "next/server";

import { notificationSummary, type BotNotification } from "@/lib/bot-notifications";
import { getActiveWorkspaceId } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/** How many finished runs the panel carries, newest first. */
const RECENT_LIMIT = 30;

/**
 * The active workspace's bots and project chats that need the user or just
 * finished: the notification panel and the system notifications read this.
 */
export async function GET() {
  const workspaceId = await getActiveWorkspaceId();
  const select = {
    id: true,
    botId: true,
    conversationId: true,
    status: true,
    needsInput: true,
    result: true,
    error: true,
    finishedAt: true,
    bot: { select: { name: true, kind: true, project: { select: { name: true } } } },
    conversation: { select: { lastReadAt: true } },
  } as const;
  const [recent, bots] = await Promise.all([
    prisma.botRun.findMany({
      where: { bot: { workspaceId }, status: { in: ["completed", "error"] }, finishedAt: { not: null } },
      orderBy: { finishedAt: "desc" },
      take: RECENT_LIMIT,
      select,
    }),
    // Each bot's latest run: a question is still open only while it is the
    // last thing that happened in that chat.
    prisma.bot.findMany({
      where: { workspaceId },
      select: { runs: { orderBy: { createdAt: "desc" }, take: 1, select } },
    }),
  ]);
  const latest = bots.flatMap((b) => b.runs);
  const latestIds = new Set(latest.map((r) => r.id));
  // A question older than the recent window still shows while it is open.
  const rows = [...recent, ...latest.filter((r) => r.needsInput && r.status === "completed" && !recent.some((x) => x.id === r.id))];

  const list: BotNotification[] = rows.map((r) => ({
    id: r.id,
    botId: r.botId,
    conversationId: r.conversationId,
    botName: r.bot.name,
    botKind: r.bot.kind,
    projectName: r.bot.project?.name ?? null,
    status: r.status === "error" ? "error" : "completed",
    needsInput: r.needsInput,
    // In a project's conversation, a question you have read no longer calls you (lib/bot-conversations).
    waiting:
      r.needsInput &&
      latestIds.has(r.id) &&
      !(r.conversation?.lastReadAt && r.finishedAt && r.conversation.lastReadAt >= r.finishedAt),
    summary: notificationSummary(r.status === "error" ? r.error : r.result),
    at: (r.finishedAt ?? new Date()).toISOString(),
  }));
  return NextResponse.json({ notifications: list });
}
