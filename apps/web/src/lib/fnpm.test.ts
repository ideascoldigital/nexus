import assert from "node:assert/strict";
import { test } from "node:test";

import { fnpmRunCommand, toFnpmCommand } from "./fnpm";

test("fnpm is set up once with the repo's own manager, then installs and runs", () => {
  assert.equal(fnpmRunCommand("pnpm", "dev"), "[ -d .fnpm ] || fnpm setup pnpm; fnpm install && fnpm run dev");
  assert.equal(fnpmRunCommand("npm", "start:dev", false), "[ -d .fnpm ] || fnpm setup npm; fnpm run start:dev");
});

test("an unknown manager falls back to npm, never into the command line", () => {
  assert.equal(fnpmRunCommand("rm -rf /", "dev"), "[ -d .fnpm ] || fnpm setup npm; fnpm install && fnpm run dev");
});

test("the chat's plain package-manager commands go through fnpm", () => {
  assert.equal(toFnpmCommand("pnpm install && pnpm dev"), "[ -d .fnpm ] || fnpm setup pnpm; fnpm install && fnpm run dev");
  assert.equal(toFnpmCommand("npm i && npm run start:dev"), "[ -d .fnpm ] || fnpm setup npm; fnpm install && fnpm run start:dev");
  assert.equal(toFnpmCommand("bun dev"), "[ -d .fnpm ] || fnpm setup bun; fnpm run dev");
  assert.equal(toFnpmCommand("yarn && yarn dev"), "[ -d .fnpm ] || fnpm setup yarn; fnpm install && fnpm run dev");
  assert.equal(toFnpmCommand("pnpm install"), "[ -d .fnpm ] || fnpm setup pnpm; fnpm install");
});

test("anything that is not a plain install-and-run is left alone", () => {
  for (const c of [
    "pnpm dev --port 4000",
    "pnpm add left-pad",
    "npm install && pnpm dev",
    "docker compose up",
    "[ -d .fnpm ] || fnpm setup pnpm; fnpm install && fnpm run dev",
    "pnpm install && pnpm build && pnpm start",
    "npm",
  ]) {
    assert.equal(toFnpmCommand(c), c);
  }
});
