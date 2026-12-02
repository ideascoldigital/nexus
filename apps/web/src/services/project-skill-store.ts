// A project's installed skills with their text, for its Nexus chat (spec 39).
// Server-side only.

import fs from "node:fs/promises";

import { prisma } from "@nexux/db";

import { stripFrontmatter, type ProjectSkillText } from "@/lib/nexus-skills";

/** The project's installed skills with their text: the database's, else the SKILL.md on disk. */
export async function loadProjectSkills(projectId: string): Promise<ProjectSkillText[]> {
  const rows = await prisma.projectSkill.findMany({
    where: { projectId },
    include: { skill: { select: { name: true, description: true, body: true, path: true } } },
  });
  const out: ProjectSkillText[] = [];
  for (const { skill } of rows) {
    let body = skill.body?.trim() ?? "";
    const file = skill.path ? (skill.path.endsWith(".md") ? skill.path : `${skill.path}/SKILL.md`) : null;
    const onDisk = file ? await fs.access(file).then(() => true, () => false) : false;
    if (!body && file && onDisk) body = stripFrontmatter(await fs.readFile(file, "utf8").catch(() => ""));
    out.push({ name: skill.name, description: skill.description, body, file: onDisk ? file : null });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
