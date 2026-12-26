import { prisma } from "@nexux/db";
import { NextResponse } from "next/server";

import { buildStatusSummary, cpuPercent } from "@/lib/status-summary";
import { recordSample } from "@/lib/tray-history";
import { loadTrayPrefs } from "@/lib/tray-prefs-store";
import { getActiveWorkspaceId } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/**
 * What the desktop shell prints in the menu bar / tray and on the Dock icon.
 * The shell cannot query the database, so the page polls this and hands the
 * result to `set_status`; the wording lives in `lib/status-summary` so it can
 * be tested. Each call also adds a CPU/memory sample for the popover's charts.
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
  const prefs = await loadTrayPrefs();

  const [botRuns, tasks, sandboxes, waiting] = await Promise.all([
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
      select: { name: true, provider: true, createdAt: true },
    }),
    // A conversation whose latest reply ends asking for the user.
    prisma.botConversation.findMany({
      where: { settledAt: null, bot: { workspaceId, projectId: { not: null } } },
      select: { id: true, title: true, bot: { select: { project: { select: { name: true } } } }, runs: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, needsInput: true } } },
    }),
  ]);

  const conversations = [
    ...botRuns.map((r) => ({
      name: r.conversation?.title ?? r.bot.name,
      where: r.conversation?.place ?? "bot",
    })),
    ...tasks.map((t) => ({ name: t.sandbox.project.name, where: t.sandbox.provider })),
  ];
  const needing = waiting.filter((c) => c.runs[0]?.status === "completed" && c.runs[0].needsInput);

  const cpu = sampleCpu();
  const rss = process.memoryUsage().rss;
  recordSample({ at: Date.now(), cpu, rss });

  const summary = buildStatusSummary({
    conversations,
    needsYou: needing.length,
    sandboxes: sandboxes.map((s) => ({ name: s.name, provider: s.provider, hours: (Date.now() - s.createdAt.getTime()) / 3_600_000 })),
    cpuPercent: cpu,
    rssBytes: rss,
    density: prefs.density,
    notifySandbox: prefs.notifySandbox,
  });
  return NextResponse.json(summary);
}
