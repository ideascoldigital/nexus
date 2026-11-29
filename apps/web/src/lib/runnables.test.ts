import assert from "node:assert/strict";
import { test } from "node:test";

import { packageManagerOf, runnablesOf } from "./runnables";

const pkg = JSON.stringify({ scripts: { build: "next build", dev: "next dev", lint: "biome", start: "next start", postinstall: "x", test: "vitest" } });

test("a JS repo offers its scripts, the app-starting ones first, with its own package manager", () => {
  const r = runnablesOf("web", ["package.json", "pnpm-lock.yaml"], pkg);
  assert.deepEqual(r.map((x) => [x.name, x.primary]), [["dev", true], ["start", true], ["build", false], ["lint", false], ["test", false]]);
  assert.equal(r[0]!.command, "pnpm install && pnpm dev");
});

test("installed dependencies skip the install; npm scripts use npm run", () => {
  const r = runnablesOf("api", ["package.json", "package-lock.json", "node_modules"], pkg);
  assert.equal(r[0]!.command, "npm run dev");
});

test("lifecycle hooks are never offered", () => {
  assert.ok(!runnablesOf("web", ["package.json"], pkg).some((x) => x.name === "postinstall"));
});

test("Go and Rust repos run their main package", () => {
  assert.deepEqual(runnablesOf("svc", ["go.mod"], null).map((x) => x.command), ["go run ."]);
  assert.deepEqual(runnablesOf("cli", ["Cargo.toml"], null).map((x) => x.command), ["cargo run"]);
  assert.deepEqual(runnablesOf("docs", ["README.md"], null), []);
});

test("the package manager comes from the lockfile", () => {
  assert.equal(packageManagerOf(["yarn.lock"]), "yarn");
  assert.equal(packageManagerOf(["bun.lock"]), "bun");
  assert.equal(packageManagerOf([]), "npm");
});
