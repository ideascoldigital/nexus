import { prisma } from "@nexux/db";
import { NextResponse } from "next/server";

import { channelById } from "@/lib/bot-channels";
import { getActiveWorkspaceId } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/**
 * The workspace's teams (spec 43). The inbox reads this to name its sections;
 * with no team it comes back empty and nothing in the UI changes.
 */
export async function GET() {
  const workspaceId = await getActiveWorkspaceId();
  const teams = await prisma.botTeam.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { bots: true } } },
  });
  return NextResponse.json(
    teams.map((s) => ({
      id: s.id,
      name: s.name,
      tagline: s.tagline,
      slug: s.slug,
      channel: channelById(s.channelId)?.label ?? null,
      channelId: s.channelId,
      sheetId: s.sheetId,
      measuredOn: s.measuredOn,
      bots: s._count.bots,
    })),
  );
}
