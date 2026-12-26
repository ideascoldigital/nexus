import { prisma } from "@nexux/db";
import { NextResponse } from "next/server";

import { summarizeUsage, startOfDay, type TrayUsage } from "@/lib/tray-usage";
import { trayHistory, type TraySample } from "@/lib/tray-history";
import { loadTrayPrefs } from "@/lib/tray-prefs-store";
import type { TrayPrefs } from "@/lib/tray-prefs";
import { getActiveWorkspaceId } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/** What the menu bar popover (/tray) shows. CPU and memory come from the samples the status poll keeps. */

export type TraySession = {
  id: string;
  botId: string;
  /** null for a bot that is not a project chat: it opens the bot, not a conversation. */
  conversationId: string | null;
  title: string;
  project: string;
  place: string;
  /** working: a message is running. needs: the reply asks for you. unread: finished, not opened. */
  state: "working" | "needs" | "unread" | "idle" | "error";
  snippet: string;
  at: string;
};

export type TraySandbox = {
  id: string;
  projectId: string;
  name: string;
  provider: string;
  /** Docker on this machine can be paused; a cloud one is destroyed (it bills). */
  cloud: boolean;
  hours: number;
};

export type TrayData = {
  sessions: TraySession[];
  working: number;
  needs: number;
  sandboxes: TraySandbox[];
  history: TraySample[];
  cpu: number | null;
  rssBytes: number;
  prefs: TrayPrefs;
  usage: TrayUsage;
};

const CLOUD = new Set(["civo", "aws"]);

export async function GET() {
  const workspaceId = await getActiveWorkspaceId();
  const now = new Date();
  const [convs, botRuns, sandboxes, prefs, usageRuns] = await Promise.all([
    prisma.botConversation.findMany({
      where: { settledAt: null, bot: { workspaceId, projectId: { not: null } } },
      orderBy: { lastActivityAt: "desc" },
      take: 6,
      include: {
        bot: { select: { project: { select: { name: true } } } },
        runs: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, result: true, error: true, finishedAt: true, needsInput: true } },
      },
    }),
    // Bots with a computer of their own: shown while they work.
    prisma.botRun.findMany({
      where: { status: { in: ["running", "queued"] }, conversationId: null, bot: { workspaceId, projectId: null } },
      orderBy: { createdAt: "desc" },
      take: 4,
      select: { id: true, botId: true, createdAt: true, bot: { select: { name: true, role: true } } },
    }),
    prisma.sandbox.findMany({
      where: { status: "running", archived: false, project: { workspaceId } },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, projectId: true, name: true, provider: true, createdAt: true },
    }),
    loadTrayPrefs(),
    // The last seven days of runs: what they read, wrote and cost.
    prisma.botRun.findMany({
      where: { createdAt: { gte: startOfDay(now, 6) }, bot: { workspaceId }, status: { in: ["completed", "error"] } },
      select: {
        createdAt: true,
        costUsd: true,
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        model: true,
        bot: { select: { name: true, project: { select: { name: true } } } },
      },
    }),
  ]);

  const sessions: TraySession[] = convs.map((c) => {
    const run = c.runs[0];
    const working = run?.status === "running" || run?.status === "queued";
    const needs = run?.status === "completed" && run.needsInput;
    const unread =
      run?.status === "completed" && run.finishedAt !== null && (c.lastReadAt === null || c.lastReadAt < run.finishedAt);
    const text = working ? "" : (run?.status === "error" ? run.error : run?.result) ?? "";
    return {
      id: c.id,
      botId: c.botId,
      conversationId: c.id,
      title: c.title ?? "Untitled",
      project: c.bot.project?.name ?? "",
      place: c.place,
      state: working ? "working" : needs ? "needs" : run?.status === "error" ? "error" : unread ? "unread" : "idle",
      snippet: text.replace(/\s+/g, " ").trim().slice(0, 120),
      at: c.lastActivityAt.toISOString(),
    };
  });
  for (const r of botRuns) {
    sessions.push({
      id: r.id,
      botId: r.botId,
      conversationId: null,
      title: r.bot.name,
      project: r.bot.name,
      place: "bot",
      state: "working",
      snippet: r.bot.role ?? "",
      at: r.createdAt.toISOString(),
    });
  }
  // What asks for you first, then what works.
  const order = { needs: 0, working: 1, error: 2, unread: 3, idle: 4 } as const;
  sessions.sort((a, b) => order[a.state] - order[b.state]);

  const history = trayHistory();
  const last = history.at(-1);
  const data: TrayData = {
    sessions,
    working: sessions.filter((s) => s.state === "working").length,
    needs: sessions.filter((s) => s.state === "needs").length,
    sandboxes: sandboxes.map((s) => ({
      id: s.id,
      projectId: s.projectId,
      name: s.name,
      provider: s.provider,
      cloud: CLOUD.has(s.provider),
      hours: (Date.now() - s.createdAt.getTime()) / 3_600_000,
    })),
    history,
    cpu: last?.cpu ?? null,
    rssBytes: last?.rss ?? process.memoryUsage().rss,
    prefs,
    usage: summarizeUsage(
      usageRuns.map((u) => ({ ...u, source: u.bot.project?.name ?? u.bot.name })),
      now,
    ),
  };
  return NextResponse.json(data);
}
