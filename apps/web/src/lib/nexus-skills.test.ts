import assert from "node:assert/strict";
import { test } from "node:test";

import { nexusSkillCommand, renderProjectSkills, stripFrontmatter } from "./nexus-skills";

test("no skills, no section", () => {
  assert.equal(renderProjectSkills([]), "");
});

test("each skill goes in whole, with how to use it", () => {
  const out = renderProjectSkills([{ name: "tdd", description: "Test first", body: "Write the test, then the code." }]);
  assert.match(out, /always use them/);
  assert.match(out, /## tdd/);
  assert.match(out, /Write the test, then the code\./);
  assert.match(out, /not in the Skill tool/);
});

test("a skill past the budget goes by its description", () => {
  const big = "x".repeat(12_000);
  const out = renderProjectSkills([
    { name: "a", description: null, body: big },
    { name: "b", description: null, body: big },
    { name: "c", description: null, body: big },
    { name: "d", description: "Do d", body: big },
  ]);
  assert.match(out, /## d\nDo d\n\(Too long/);
});

test("frontmatter is dropped from SKILL.md", () => {
  assert.equal(stripFrontmatter("---\nname: x\ndescription: y\n---\n\n# Body"), "# Body");
  assert.equal(stripFrontmatter("# No frontmatter"), "# No frontmatter");
});

test("a long skill is pointed at by its file, never cut in half", () => {
  const out = renderProjectSkills([
    { name: "ui-ux-pro-max", description: "UI and UX", body: "y".repeat(17_370), file: "/Users/me/.claude/skills/ui-ux-pro-max/SKILL.md" },
  ]);
  assert.match(out, /Its file: \/Users\/me\/\.claude\/skills\/ui-ux-pro-max\/SKILL\.md — Read it whole/);
  assert.ok(!out.includes("(cut)"));
  assert.ok(!out.includes("y".repeat(100)));
});

test("asking for a skill by name says where it is, not to load it", () => {
  const msg = nexusSkillCommand("/UI-UX-Pro-Max mejora la UI", ["ui-ux-pro-max"]);
  assert.match(msg, /^Use this project's "ui-ux-pro-max" skill for this: it is in your instructions/);
  assert.match(msg, /\n\nmejora la UI$/);
  assert.ok(!/load it/.test(msg));
  assert.equal(nexusSkillCommand("/other x", ["ui-ux-pro-max"]), "/other x");
  assert.equal(nexusSkillCommand("mejora la UI", ["ui-ux-pro-max"]), "mejora la UI");
});

