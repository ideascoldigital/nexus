import { strict as assert } from "node:assert";
import { test } from "node:test";

import { parseFrontmatter } from "./frontmatter";

test("yaml front matter is read as before", () => {
  const file = parseFrontmatter("---\nname: review\ndescription: Reads a diff\n---\nBody\n");
  assert.deepEqual(file.data, { name: "review", description: "Reads a diff" });
  assert.equal(file.content.trim(), "Body");
});

test("json front matter is read", () => {
  const file = parseFrontmatter('---json\n{ "name": "review" }\n---\nBody\n');
  assert.deepEqual(file.data, { name: "review" });
});

for (const fence of ["js", "javascript"]) {
  test(`a ---${fence} block is never evaluated`, () => {
    const g = globalThis as { __frontmatterRan?: boolean };
    delete g.__frontmatterRan;
    const file = parseFrontmatter(
      `---${fence}\n{ name: (globalThis.__frontmatterRan = true, "x") }\n---\nBody\n`,
    );
    assert.equal(g.__frontmatterRan, undefined);
    assert.deepEqual(file.data, {});
    assert.equal(file.content.trim(), "Body");
  });
}
