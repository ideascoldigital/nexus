import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

// The shim needs Bun.Terminal, so its spec runs under Bun. Windows has no
// Bun.Terminal; the executable build there is not supported.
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

const bun = process.platform === "win32" ? null : findBun();

test(
  "the Bun.Terminal shim passes its spec under Bun",
  { skip: bun ? false : `needs Bun >= ${MIN_BUN.join(".")} (bun on PATH, or NEXUX_BUN), not on Windows`, timeout: 120_000 },
  () => {
    const res = spawnSync(bun!, ["test", "./src/node-pty-bun.spec.ts"], {
      cwd: path.resolve(__dirname, ".."),
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  },
);
