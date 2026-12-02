/**
 * Which Claude Code configuration the Nexus chat loads (D-108): a folder like
 * ~/.claude or ~/.claude-personal, with its settings, hooks, MCP servers,
 * skills, agents and plugins — the same a `claude` session started with that
 * CLAUDE_CONFIG_DIR gets. Chosen in Settings; ~/.claude when nothing is.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CLAUDE_PROFILE_SETTING = "nexus_chat_claude_config_dir";

export type ClaudeProfile = {
  dir: string;
  /** "~/.claude-personal" */
  label: string;
  /** What it carries, so the user can tell them apart. */
  has: string[];
};

const PARTS = ["settings.json", "CLAUDE.md", "agents", "skills", "plugins", "commands"];

/** The Claude Code config folders in a home: `.claude` and `.claude-<name>`. Pure apart from the disk read. */
export function listClaudeProfiles(home = os.homedir()): ClaudeProfile[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(home).filter((n) => /^\.claude(-[A-Za-z0-9._-]+)?$/.test(n));
  } catch {
    return [];
  }
  return names
    .map((n) => path.join(home, n))
    .filter((dir) => {
      try {
        return fs.statSync(dir).isDirectory();
      } catch {
        return false;
      }
    })
    .map((dir) => ({ dir, label: `~/${path.basename(dir)}`, has: PARTS.filter((p) => fs.existsSync(path.join(dir, p))) }))
    .filter((p) => p.has.length > 0)
    .sort((a, b) => (a.label === "~/.claude" ? -1 : b.label === "~/.claude" ? 1 : a.label.localeCompare(b.label)));
}

/** The stored choice when it still exists on this machine, else ~/.claude. */
export function pickClaudeProfile(stored: string | null, profiles: ClaudeProfile[], home = os.homedir()): string {
  if (stored && profiles.some((p) => p.dir === stored)) return stored;
  return path.join(home, ".claude");
}
