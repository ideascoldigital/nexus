import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { moveBotToTeam } from "@/services/teams";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

const bodySchema = z
  .object({
    /** The team to put the bot in; null takes it out of the one it is in. */
    teamId: z.string().trim().min(1).max(40).nullable(),
    /** The person agreed to move the bot that holds the team's channel session. */
    confirmed: z.boolean().optional(),
  })
  .strict();

/**
 * Move a bot in or out of a team (D-136). A refusal carries `problem`, a code
 * the UI says in its own language; 409 is the one that only asks to confirm.
 */
export async function PUT(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const r = bodySchema.safeParse(await req.json().catch(() => null));
  if (!r.success) {
    return NextResponse.json({ error: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  }
  const result = await moveBotToTeam(botId, r.data.teamId, { confirmed: r.data.confirmed });
  if (!result.ok) return NextResponse.json({ error: result.error, problem: result.problem }, { status: result.status });
  return NextResponse.json({ teamId: result.teamId });
}
