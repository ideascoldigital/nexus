import { prisma } from "@nexux/db";
import { NextResponse } from "next/server";

import { cpuPercent } from "@/lib/status-summary";
import { getActiveWorkspaceId } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/** What the menu bar popover (/tray) shows: richer than the Dock badge's summary. */

type Sample = { user: number; system: number; atMs: number };
const g = globalThis as unknown as { __nexusTraySample?: Sample };

function sampleCpu(): number | null {
  const u = process.cpuUsage();
  const now: Sample = { user: u.user, system: u.system, atMs: Date.now() };
  const before = g.__nexusTraySample;
  g.__nexusTraySample = now;
  return before ? cpuPercent(before, now) : null;
}

export type TraySession = {
  id: string;
  botId: string;
  title: string;
  project: string;
  place: string;
  /** working: a message is running or queued. unread: it finished and has not been opened. */
  state: "working" | "unread" | "idle" | "error";
  snippet: string;
  at: string;
};

export async function GET() {
  const workspaceId = await getActiveWorkspaceId();
  const [convs, sandboxes] = await Promise.all([
    prisma.botConversation.findMany({
      where: { settledAt: null, bot: { workspaceId, projectId: { not: null } } },
      orderBy: { lastActivityAt: "desc" },
      take: 6,
      include: {
        bot: { select: { project: { select: { name: true } } } },
        runs: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, result: true, error: true, finishedAt: true } },
      },
    }),
    prisma.sandbox.findMany({
      where: { status: "running", archived: false, project: { workspaceId } },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, name: true, provider: true },
    }),
  ]);

  const sessions: TraySession[] = convs.map((c) => {
    const run = c.runs[0];
    const working = run?.status === "running" || run?.status === "queued";
    const unread =
      run?.status === "completed" && run.finishedAt !== null && (c.lastReadAt === null || c.lastReadAt < run.finishedAt);
    const text = working ? "" : (run?.status === "error" ? run.error : run?.result) ?? "";
    return {
      id: c.id,
      botId: c.botId,
      title: c.title ?? "Untitled",
      project: c.bot.project?.name ?? "",
      place: c.place,
      state: working ? "working" : run?.status === "error" ? "error" : unread ? "unread" : "idle",
      snippet: text.replace(/\s+/g, " ").trim().slice(0, 120),
      at: c.lastActivityAt.toISOString(),
    };
  });

  return NextResponse.json({
    sessions,
    working: sessions.filter((s) => s.state === "working").length,
    sandboxes,
    cpu: sampleCpu(),
    rssBytes: process.memoryUsage().rss,
  });
}
