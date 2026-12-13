import { NextResponse } from "next/server";

import { captureTeam } from "@/services/teams";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ teamId: string }> };

/**
 * A running team back as a TEAM.md (spec 43). A photo of what is running, never
 * a live document: the loop is to change the bots and export again.
 */
export async function GET(_req: Request, { params }: Params) {
  const { teamId } = await params;
  const captured = await captureTeam(teamId);
  if (!captured) return NextResponse.json({ error: "Team not found" }, { status: 404 });
  return new NextResponse(captured.md, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${captured.slug}-TEAM.md"`,
      // The skills travel with it; the UI says which, so nobody ships a team
      // whose criteria stayed behind.
      "X-Nexux-Team-Skills": captured.skills.join(","),
    },
  });
}
