// A project's skills in its Nexus chat (spec 39). The chat has no computer and
// no file tools outside the project, so it cannot load a skill the way Claude
// Code does: the skills installed in the project go into its instructions on
// every message, in full, and it follows them whenever they fit. Pure; the
// database side is services/project-skill-store.ts.

export type ProjectSkillText = { name: string; description: string | null; body: string };

/** Per skill and in all: enough for real SKILL.md files, without drowning the prompt. */
const MAX_SKILL = 12_000;
const MAX_TOTAL = 40_000;

/** SKILL.md without its frontmatter. Pure. */
export function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
}

/** The instructions' section for the project's skills, or "" when it has none. Pure. */
export function renderProjectSkills(skills: ProjectSkillText[]): string {
  if (!skills.length) return "";
  const parts = [
    "# This project's skills — always use them",
    `The user installed these skills in this project. Follow each one whenever it fits what you are doing, without being asked; when a message starts with "/<name>", use that skill for it. You have no shell, so you cannot run a skill's scripts: do its steps with your tools, and when a step needs a shell, give it to the user as a Run card.`,
  ];
  let total = 0;
  for (const s of skills) {
    let body = s.body.trim();
    if (body.length > MAX_SKILL) body = `${body.slice(0, MAX_SKILL)}\n…(cut)`;
    if (total + body.length > MAX_TOTAL) {
      parts.push("", `## ${s.name}`, s.description?.trim() || "", "(Too long to include with the others: apply it from its description.)");
      continue;
    }
    total += body.length;
    parts.push("", `## ${s.name}`, ...(s.description?.trim() ? [`_${s.description.trim()}_`] : []), "", body);
  }
  return parts.join("\n");
}
