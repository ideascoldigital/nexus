import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

// The shim needs bun:sqlite, so this runs it under Bun: its own spec, then
// this package's Prisma suite with better-sqlite3 resolved to it.
const MIN_BUN = [1, 5, 0];

function findBun(): string | null {
  const bin = process.env.NEXUX_BUN || "bun";
  const res = spawnSync(bin, ["--version"], { encoding: "utf8" });
  if (res.status !== 0) return null;
  const version = res.stdout.trim().split(/[.-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) {
    if (version[i] !== MIN_BUN[i]) return version[i] > MIN_BUN[i] ? bin : null;
  }
  return bin;
}

const bun = findBun();
const skip = bun ? false : `needs Bun >= ${MIN_BUN.join(".")} (bun on PATH, or NEXUX_BUN)`;

// One process per file, as `tsx --test` runs them: client.ts is a singleton
// that each file sets up with its own database.
for (const file of [
  "better-sqlite3-bun.spec.ts",
  "client.test.ts",
  "migrate.test.ts",
  "vault-extension.test.ts",
]) {
  test(`under Bun on the shim: ${file}`, { skip, timeout: 120_000 }, () => {
    const res = spawnSync(bun!, ["test", "--preload", "./src/bun-shim-preload.ts", `./src/${file}`], {
      cwd: path.resolve(__dirname, ".."),
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  });
}
