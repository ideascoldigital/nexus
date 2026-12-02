/** The stored choice of Claude Code configuration for the Nexus chat (lib/claude-profiles). */

import { prisma } from "@nexux/db";

import { CLAUDE_PROFILE_SETTING, listClaudeProfiles, pickClaudeProfile } from "@/lib/claude-profiles";

export async function storedClaudeProfile(): Promise<string | null> {
  const row = await prisma.settings.findUnique({ where: { key: CLAUDE_PROFILE_SETTING } }).catch(() => null);
  return row?.value ?? null;
}

/** The folder the Nexus chat runs Claude Code with. */
export async function nexusClaudeConfigDir(): Promise<string> {
  return pickClaudeProfile(await storedClaudeProfile(), listClaudeProfiles());
}
