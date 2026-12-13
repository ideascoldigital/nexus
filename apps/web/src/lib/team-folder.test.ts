import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readTeamFolder } from "./team-folder";

const TEAM = `---
name: Ventas
bots:
  - name: Mateo
    skills: [venta-en-frio]
---
Lo que mide.
`;

async function folder(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "nexux-team-"));
  for (const [path, body] of Object.entries(files)) {
    const full = join(dir, path);
    await mkdir(join(full, ".."), { recursive: true });
    await writeFile(full, body);
  }
  return dir;
}

test("a folder reads TEAM.md and the skills that travel inside it", async () => {
  const dir = await folder({
    "TEAM.md": TEAM,
    "skills/venta-en-frio/SKILL.md": "---\nname: venta-en-frio\ndescription: Cómo escribir en frío\n---\nEl criterio.\n",
  });
  const { folder: f, errors } = await readTeamFolder(dir);
  assert.deepEqual(errors, []);
  assert.equal(f!.parsed.team.name, "Ventas");
  assert.deepEqual(f!.skills, [{ name: "venta-en-frio", description: "Cómo escribir en frío", body: "El criterio." }]);
});

test("a skill a bot asks for but the folder does not carry is reported, not silently dropped", async () => {
  const dir = await folder({ "TEAM.md": TEAM });
  const { folder: f, errors } = await readTeamFolder(dir);
  assert.ok(f, "the team still installs");
  assert.deepEqual(errors, ["skills: venta-en-frio"]);
});

test("a skill folder that tries to leave its place is refused", async () => {
  const dir = await folder({ "TEAM.md": TEAM.replace("venta-en-frio", "../../etc") });
  const { errors } = await readTeamFolder(dir);
  assert.deepEqual(errors, ["skills: ../../etc: not a safe folder name"]);
});

test("no TEAM.md, and a broken one, come back as errors", async () => {
  const empty = await folder({ "README.md": "x" });
  assert.match((await readTeamFolder(empty)).errors[0]!, /no TEAM\.md/);
  const broken = await folder({ "TEAM.md": "---\nname: X\nbots: []\n---\n" });
  const { folder: f, errors } = await readTeamFolder(broken);
  assert.equal(f, null);
  assert.ok(errors.some((e) => e.startsWith("bots:")));
});
