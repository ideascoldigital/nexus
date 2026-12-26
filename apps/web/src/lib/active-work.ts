// What Nexus is working on right now, for the moment an update asks to restart:
// messages running or queued in the chats and bots, and tasks running in
// sandboxes. A restart cuts all of it; the chats pick their message back up
// (lib/nexus-resume.ts), but a restart in the middle is still a pause.

import { prisma } from "@nexux/db";

export type ActiveWork = {
  /** Messages running or waiting in a chat or a bot. */
  runs: number;
  /** Tasks running on a sandbox. */
  tasks: number;
  total: number;
  /** A few of them, for the notice: "acme · deploy". */
  names: string[];
};

export async function activeWork(): Promise<ActiveWork> {
  const [runs, tasks] = await Promise.all([
    prisma.botRun.findMany({
      where: { status: { in: ["running", "queued"] } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { conversation: { select: { title: true } }, bot: { select: { name: true, project: { select: { name: true } } } } },
    }),
    prisma.sandboxTask.count({ where: { status: "running" } }),
  ]);
  const names = [
    ...new Set(
      runs.map((r) => (r.bot.project ? `${r.bot.project.name}${r.conversation?.title ? ` · ${r.conversation.title}` : ""}` : r.bot.name)),
    ),
  ].slice(0, 3);
  return { runs: runs.length, tasks, total: runs.length + tasks, names };
}
