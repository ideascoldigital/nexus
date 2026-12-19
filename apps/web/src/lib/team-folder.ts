// Reading a team folder from disk (spec 43). Kept out of `services/teams.ts` so
// it carries no Prisma import: what a folder holds can then be checked without
// a database, which is also how its tests run.
//
//   ventas-colegios/
//     TEAM.md                        <- front matter + the README body
//     skills/venta-en-frio/SKILL.md <- the criteria, travelling with the team

import { parseFrontmatter } from "@/lib/frontmatter";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

import { parseTeam, type ParsedTeam } from "@/lib/bot-teams";

export type TeamSkillFile = { name: string; description: string; body: string };
export type TeamFolder = { parsed: ParsedTeam; skills: TeamSkillFile[] };

const MAX_SKILL_BYTES = 200_000;

/** One safe path segment, as bot skills require of theirs (spec 38). */
function safeSegment(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) && !name.includes("..");
}

/**
 * Read a team folder: TEAM.md plus the skills that travel inside it. A team that
 * only names its skills hands over nothing, so a missing skill folder is worth
 * reporting rather than installing silently.
 */
export async function readTeamFolder(dir: string): Promise<{ folder: TeamFolder | null; errors: string[] }> {
  let md: string;
  try {
    md = await readFile(join(dir, "TEAM.md"), "utf8");
  } catch {
    return { folder: null, errors: [`no TEAM.md in ${dir}`] };
  }
  const { parsed, errors } = parseTeam(md);
  if (!parsed) return { folder: null, errors };

  const skills: TeamSkillFile[] = [];
  const missing: string[] = [];
  const wanted = new Set(parsed.team.bots.flatMap((b) => b.skills));
  let present: string[] = [];
  try {
    present = await readdir(join(dir, "skills"));
  } catch {
    present = [];
  }
  for (const name of wanted) {
    if (!safeSegment(name)) {
      missing.push(`${name}: not a safe folder name`);
      continue;
    }
    if (!present.includes(name)) {
      missing.push(name);
      continue;
    }
    const file = join(dir, "skills", name, "SKILL.md");
    try {
      const info = await stat(file);
      if (info.size > MAX_SKILL_BYTES) {
        missing.push(`${name}: SKILL.md over ${MAX_SKILL_BYTES} bytes`);
        continue;
      }
      const raw = await readFile(file, "utf8");
      const f = parseFrontmatter(raw);
      const data = f.data as { name?: unknown; description?: unknown };
      skills.push({
        name: typeof data.name === "string" && data.name.trim() ? data.name.trim().slice(0, 80) : name,
        description: typeof data.description === "string" ? data.description.trim().slice(0, 1000) : "",
        body: f.content.trim(),
      });
    } catch {
      missing.push(`${name}: no SKILL.md`);
    }
  }
  return { folder: { parsed, skills }, errors: missing.map((m) => `skills: ${m}`) };
}

