import assert from "node:assert/strict";
import { test } from "node:test";

import { renderProjectSkills, stripFrontmatter } from "./nexus-skills";

test("no skills, no section", () => {
  assert.equal(renderProjectSkills([]), "");
});

test("each skill goes in whole, with how to use it", () => {
  const out = renderProjectSkills([{ name: "tdd", description: "Test first", body: "Write the test, then the code." }]);
  assert.match(out, /always use them/);
  assert.match(out, /## tdd/);
  assert.match(out, /Write the test, then the code\./);
  assert.match(out, /"\/<name>"/);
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
