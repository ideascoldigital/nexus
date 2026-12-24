import { prisma } from "@nexux/db";
import { NextResponse } from "next/server";

import { buildStatusSummary, cpuPercent } from "@/lib/status-summary";
import { getActiveWorkspaceId } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/**
 * What the desktop shell prints in the menu bar / tray and on the Dock icon.
 * The shell cannot query the database, so the page polls this and hands the
 * result to `set_status`; the wording lives in `lib/status-summary` so it can
 * be tested.
 */

type Sample = { user: number; system: number; atMs: number };
const g = globalThis as unknown as { __nexusCpuSample?: Sample };

function sampleCpu(): number | null {
  const u = process.cpuUsage();
  const now: Sample = { user: u.user, system: u.system, atMs: Date.now() };
  const before = g.__nexusCpuSample;
  g.__nexusCpuSample = now;
  return before ? cpuPercent(before, now) : null;
}

export async function GET() {
  const workspaceId = await getActiveWorkspaceId();
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);

  const [botRuns, tasks, sandboxes, botSpend, taskSpend] = await Promise.all([
    prisma.botRun.findMany({
      where: { status: { in: ["running", "queued"] }, bot: { workspaceId } },
      select: { bot: { select: { name: true } }, conversation: { select: { title: true, place: true } } },
    }),
    prisma.sandboxTask.findMany({
      where: { status: { in: ["running", "queued"] }, sandbox: { project: { workspaceId } } },
      select: { sandbox: { select: { name: true, provider: true, project: { select: { name: true } } } } },
    }),
    prisma.sandbox.findMany({
      where: { status: "running", archived: false, project: { workspaceId } },
      orderBy: { createdAt: "desc" },
      select: { name: true, provider: true },
    }),
    prisma.botRun.aggregate({
      _sum: { costUsd: true },
      where: { finishedAt: { gte: midnight }, bot: { workspaceId } },
    }),
    prisma.sandboxTask.aggregate({
      _sum: { costUsd: true },
      where: { finishedAt: { gte: midnight }, sandbox: { project: { workspaceId } } },
    }),
  ]);

  const conversations = [
    ...botRuns.map((r) => ({
      name: r.conversation?.title ?? r.bot.name,
      where: r.conversation?.place ?? "bot",
    })),
    ...tasks.map((t) => ({ name: t.sandbox.project.name, where: t.sandbox.provider })),
  ];

  const summary = buildStatusSummary({
    conversations,
    claudeSpendToday: (botSpend._sum.costUsd ?? 0) + (taskSpend._sum.costUsd ?? 0),
    sandboxes,
    cpuPercent: sampleCpu(),
    rssBytes: process.memoryUsage().rss,
  });
  return NextResponse.json(summary);
}
