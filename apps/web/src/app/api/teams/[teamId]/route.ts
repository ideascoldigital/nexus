import { prisma } from "@nexux/db";
import { NextResponse } from "next/server";

import { z } from "zod";

import { tearDownBot } from "@/lib/project-teardown";
import { budgetToday } from "@/services/budget";
import { teamDetail, updateTeamLimits } from "@/services/teams";

export const dynamic = "force-dynamic";

/** The shape of an edit. What each value may be is the format's business (applyLimitEdit). */
const limitEditSchema = z
  .object({
    channelId: z.string().trim().max(40).optional(),
    sourceId: z.string().trim().max(40).optional(),
    newRowsPerDay: z.number().optional(),
    maxTouches: z.number().optional(),
    perProspectPerDay: z.number().optional(),
    hours: z.string().trim().max(40).nullable().optional(),
    pause: z.string().trim().max(20).nullable().optional(),
    stopAfter: z.number().optional(),
    chain: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  })
  .strict();

type Params = { params: Promise<{ teamId: string }> };

/**
 * What the detail sheet shows (spec 43): read from the live state, stored
 * nowhere else. Each line is saved where it already was — the channel in its
 * connector, the routine on its bot, the quota in its counter — so this sheet
 * can be closed, or removed, without losing anything.
 */
export async function GET(_req: Request, { params }: Params) {
  const { teamId } = await params;
  const detail = await sheet(teamId);
  if (!detail) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  return NextResponse.json(detail);
}

/**
 * One shape for the sheet, so a PATCH answers exactly what a GET does. They
 * drifted once: the counters were added to the GET alone, and saving an edit
 * handed the open sheet a detail with no `today` to render.
 */
async function sheet(teamId: string) {
  const detail = await teamDetail(teamId);
  return detail && { ...detail, today: await budgetToday("team", teamId) };
}

/**
 * Deleting a team leaves its bots: they are ordinary teammates, just ungrouped.
 * With `?bots=delete` they go too — computers, chats and the chat that looks
 * after the team included — which is how a team installed for a try is undone
 * in one move. The default is the gentle one on purpose: a bot that has been
 * signed into a channel is worth more than the grouping around it.
 */
export async function DELETE(req: Request, { params }: Params) {
  const { teamId } = await params;
  const team = await prisma.botTeam.findUnique({ where: { id: teamId }, select: { id: true } });
  if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  const ids =
    new URL(req.url).searchParams.get("bots") === "delete"
      ? (await prisma.bot.findMany({ where: { teamId }, select: { id: true } })).map((b) => b.id)
      : [];
  // One at a time: each stops a computer, and a dozen destroys at once is how a
  // Docker host starts refusing them.
  for (const id of ids) await tearDownBot(id);
  await prisma.botTeam.delete({ where: { id: teamId } });
  return NextResponse.json({ ok: true, botsDeleted: ids.length });
}

/**
 * Change what the team shares. Only the numbers that live in `def`: the sheet
 * offers nothing a bot owns, so there is never a second place to edit a role or
 * an instruction. The breaker has a floor and approval has no switch at all —
 * both are refused here, in the gate, not merely left out of the UI.
 */
export async function PATCH(req: Request, { params }: Params) {
  const { teamId } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body" }, { status: 400 });
  }
  const r = limitEditSchema.safeParse(body);
  if (!r.success) {
    return NextResponse.json({ error: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  }
  const result = await updateTeamLimits(teamId, r.data);
  if (!result.ok) return NextResponse.json({ error: result.errors.join("; ") }, { status: result.status });
  return NextResponse.json(await sheet(teamId));
}
