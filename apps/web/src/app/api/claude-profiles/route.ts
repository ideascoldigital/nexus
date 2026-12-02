import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@nexux/db";

import { CLAUDE_PROFILE_SETTING, listClaudeProfiles, pickClaudeProfile } from "@/lib/claude-profiles";
import { storedClaudeProfile } from "@/services/claude-profiles";

export const dynamic = "force-dynamic";

/** The Claude Code configurations on this machine, and which one the Nexus chat loads. */
export async function GET() {
  const profiles = listClaudeProfiles();
  return NextResponse.json({ profiles, selected: pickClaudeProfile(await storedClaudeProfile(), profiles) });
}

const putSchema = z.object({ dir: z.string().min(1) });

export async function PUT(req: NextRequest) {
  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "dir is required" }, { status: 400 });
  // Only a folder from the list: never an arbitrary path to load config from.
  if (!listClaudeProfiles().some((p) => p.dir === parsed.data.dir)) {
    return NextResponse.json({ error: "Not a Claude Code configuration on this machine" }, { status: 400 });
  }
  await prisma.settings.upsert({
    where: { key: CLAUDE_PROFILE_SETTING },
    create: { key: CLAUDE_PROFILE_SETTING, value: parsed.data.dir },
    update: { value: parsed.data.dir },
  });
  return NextResponse.json({ selected: parsed.data.dir });
}
