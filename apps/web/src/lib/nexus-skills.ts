// A project's skills in its Nexus chat (spec 39). They are Nexus's own (the
// project's skill list), not files in a Claude Code config, so Claude Code's
// Skill tool does not know them: they go into the chat's instructions on every
// message, and one too long to include whole is pointed at by its file, which
// the chat reads (D-107 gave it Read and Bash). Pure; the database side is
// services/project-skill-store.ts.

export type ProjectSkillText = {
  name: string;
  description: string | null;
  body: string;
  /** Its SKILL.md on this Mac, when it has one — for the whole text and its scripts. */
  file?: string | null;
};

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
    `The user installed these skills in this project; you have them, below. Follow each one whenever it fits what you are doing, without being asked; when a message asks for one by name, use it. They are not in the Skill tool — never say a skill is missing because that tool does not list it. Where a skill is given by its file, Read that file whole before using it. A skill's scripts and references are next to its SKILL.md: run them with Bash from that folder.`,
  ];
  let total = 0;
  for (const s of skills) {
    const body = s.body.trim();
    const where = s.file ? `Its file: ${s.file}` : null;
    if (body.length > MAX_SKILL || total + body.length > MAX_TOTAL) {
      parts.push(
        "",
        `## ${s.name}`,
        s.description?.trim() || "",
        s.file
          ? `(Too long to include here. ${where} — Read it whole before you use this skill.)`
          : "(Too long to include here: apply it from its description.)",
      );
      continue;
    }
    total += body.length;
    parts.push("", `## ${s.name}`, ...(s.description?.trim() ? [`_${s.description.trim()}_`] : []), ...(where ? [where] : []), "", body);
  }
  return parts.join("\n");
}

/**
 * A message that asks for a project skill ("/name …"), spelled out for the
 * chat: use that skill, which is in its instructions — not "load it", which
 * sends the model to the Skill tool, which does not have it. Pure.
 */
export function nexusSkillCommand(prompt: string, names: string[]): string {
  const m = /^\/([\w.-]+)(?:\s+([\s\S]*))?$/.exec(prompt.trim());
  const skill = m ? names.find((n) => n.toLowerCase() === m[1]!.toLowerCase()) : undefined;
  if (!m || !skill) return prompt;
  const ask = `Use this project's "${skill}" skill for this: it is in your instructions, under "This project's skills" (Read its file first if it is given by one).`;
  const rest = (m[2] ?? "").trim();
  return rest ? `${ask}\n\n${rest}` : `${ask} Ask me what I need if it is not clear.`;
}

