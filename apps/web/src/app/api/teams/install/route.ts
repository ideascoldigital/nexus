import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getActiveWorkspaceId } from "@/lib/workspace";
import { sheetTitle } from "@/lib/bot-teams";
import { describeCron } from "@/lib/bot-routines";
import type { TeamFolder } from "@/lib/team-folder";
import { installTeam, readTeamFolder, workspaceName } from "@/services/teams";

export const dynamic = "force-dynamic";

const schema = z.object({
  /** A folder on this machine holding TEAM.md and its skills/. */
  dir: z.string().trim().min(1).max(4000),
  /** The person's pick, not the team's: a channel id from bot-channels. */
  channelId: z.string().trim().max(40).nullish(),
  /** An existing spreadsheet to keep the store in, if they have one. */
  sheetId: z.string().trim().max(200).nullish(),
  /** Read the folder and say what it would do, without writing anything. */
  dryRun: z.boolean().optional(),
});

/** Install a team: bots, their skills and their routines, in one go (spec 43). */
export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "dir is required" }, { status: 400 });
  const { dir, channelId, sheetId, dryRun } = parsed.data;

  const { folder, errors } = await readTeamFolder(dir);
  if (!folder) return NextResponse.json({ error: errors.join("; ") || "That folder has no team" }, { status: 400 });
  const workspaceId = await getActiveWorkspaceId();
  const wsName = await workspaceName(workspaceId);
  if (dryRun) return NextResponse.json(whatItBrings(folder, errors, wsName));

  const result = await installTeam({ folder, workspaceId, channelId, sheetId, workspaceName: wsName });
  return NextResponse.json({ ...result, warnings: errors }, { status: 201 });
}

/**
 * What installing this folder would write, for the dialog to show before anything
 * is written. Everything here is read from the folder: the point of looking first
 * is to see someone else's team in your own terms — how many bots, whose criteria
 * travel with them, where the data lands, what will run on a schedule and what it
 * is allowed to spend — rather than to read their YAML.
 */
function whatItBrings(folder: TeamFolder, warnings: string[], workspaceName: string) {
  const team = folder.parsed.team;
  const channel = team.channels[0];
  const source = team.sources[0];
  return {
    team: team.name,
    tagline: team.tagline,
    bots: team.bots.map((b) => ({
      name: b.name,
      kind: b.kind,
      role: b.role ?? null,
      skills: b.skills,
      /** An assistant has no computer: it answers at once and costs no container. */
      needsComputer: b.kind === "computer",
    })),
    skills: folder.skills.map((s) => s.name),
    // The title as it will read, not as the file writes it: `{workspace}` is ours, not theirs.
    store: team.store ? { name: sheetTitle(team.store.name, workspaceName), tabs: team.store.tabs.map((t) => t.name) } : null,
    routines: team.bots.flatMap((b) =>
      b.routines.map((r) => ({ bot: b.name, name: r.name ?? "", when: describeCron(r.cron) })),
    ),
    limits: {
      ...(source?.limits.new_rows_per_day ? { newRowsPerDay: source.limits.new_rows_per_day } : {}),
      ...(channel?.limits.max_touches ? { maxTouches: channel.limits.max_touches } : {}),
      ...(channel?.limits.per_prospect_per_day ? { perProspectPerDay: channel.limits.per_prospect_per_day } : {}),
      ...(channel?.limits.hours ? { hours: channel.limits.hours } : {}),
      ...(channel?.stop_if ? { stopAfter: channel.stop_if.replies_in_last } : {}),
    },
    needs: team.needs,
    warnings,
  };
}
