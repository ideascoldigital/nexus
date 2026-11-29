import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { firstLocalUrl, forgetLocalProcess, isAlive, listLocalProcesses, pinnedManagerEnv, processEnv, shimScript, startLocalProcess, stopLocalProcess } from "./local-processes";

// getConfig() reads NEXUX_DATA_DIR on each call, and the shell is picked per
// start — set here, before any test runs. A plain sh keeps the user's profile out.
process.env.NEXUX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-run-"));
process.env.SHELL = "/bin/sh";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a dev server's local URL is found in its output, colours and all", () => {
  assert.equal(firstLocalUrl("  ▲ Next.js 16\n  - Local:        \x1b[36mhttp://localhost:3002\x1b[39m\n"), "http://localhost:3002");
  assert.equal(firstLocalUrl("listening on http://0.0.0.0:3000."), "http://localhost:3000");
  assert.equal(firstLocalUrl("nothing here"), null);
});

test("a process starts detached, is listed while it runs, and stops with its group", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-repo-"));
  const p = startLocalProcess({ projectId: "p1", repo: "api", label: "API", command: "echo up at http://localhost:4321 && sleep 30", cwd });
  await wait(300);
  const [view] = listLocalProcesses("p1");
  assert.equal(view?.running, true);
  assert.equal(view?.url, "http://localhost:4321");
  assert.ok(fs.readFileSync(p.logPath, "utf8").includes("$ echo up"));
  assert.ok(stopLocalProcess(p.id));
  await wait(300);
  assert.equal(isAlive(p.pid), false);
  const after = listLocalProcesses("p1");
  assert.equal(after[0]?.running, false);
  assert.ok(after[0]?.stoppedAt);
});

test("running a repository again replaces the one already running", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-repo-"));
  const a = startLocalProcess({ projectId: "p2", repo: "ui", label: "UI", command: "sleep 30", cwd });
  await wait(200);
  const b = startLocalProcess({ projectId: "p2", repo: "ui", label: "UI", command: "sleep 30", cwd });
  await wait(300);
  assert.equal(isAlive(a.pid), false);
  assert.equal(isAlive(b.pid), true);
  stopLocalProcess(b.id);
});

test("a multi-line command or a missing folder is refused", () => {
  assert.throws(() => startLocalProcess({ projectId: "p", repo: "r", label: "r", command: "ls\nrm x", cwd: os.tmpdir() }));
  assert.throws(() => startLocalProcess({ projectId: "p", repo: "r", label: "r", command: "ls", cwd: "/nope/not/here" }));
});

test("a project's command gets the user's environment, not Nexus's", () => {
  const env = processEnv({
    HOME: "/Users/me",
    PATH: "/Users/me/nexus/node_modules/.bin:/usr/bin",
    LC_ALL: "en_US.UTF-8",
    npm_config_prefix: "/opt/homebrew",
    DATABASE_URL: "file:nexus.db",
    NODE_ENV: "development",
    PORT: "3100",
  });
  assert.equal(env.HOME, "/Users/me");
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(env.LC_ALL, "en_US.UTF-8");
  assert.equal(env.npm_config_prefix, undefined);
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal(env.NODE_ENV, undefined);
  assert.equal(env.PORT, undefined);
});

test("the repo's pinned pnpm or yarn version reaches the stand-ins", () => {
  assert.deepEqual(pinnedManagerEnv('{"packageManager":"pnpm@9.15.0+sha512.abc"}'), { NEXUX_PNPM_VERSION: "9.15.0" });
  assert.deepEqual(pinnedManagerEnv('{"packageManager":"yarn@4.5.1"}'), { NEXUX_YARN_VERSION: "4.5.1" });
  assert.deepEqual(pinnedManagerEnv('{"packageManager":"npm@10.0.0"}'), {});
  assert.deepEqual(pinnedManagerEnv("{}"), {});
  assert.deepEqual(pinnedManagerEnv(null), {});
});

test("pnpm and yarn stand-ins come first on PATH", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-repo-"));
  const p = startLocalProcess({ projectId: "p4", repo: "web", label: "Web", command: `echo "PATH=$PATH"`, cwd });
  await wait(1500);
  const line = fs.readFileSync(p.logPath, "utf8").split("\n").find((l) => l.startsWith("PATH="))!;
  assert.ok(line.split(":")[0]!.replace(/^PATH=/, "").endsWith(path.join("run", "bin")), line.slice(0, 120));
  assert.ok(fs.statSync(path.join(path.dirname(p.logPath), "..", "bin", "pnpm")).mode & 0o100);
});

test("pnpm's installing commands get the unattended flags, its scripts do not", async () => {
  const { execFileSync } = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-shim-"));
  const real = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-real-"));
  fs.writeFileSync(path.join(dir, "pnpm"), shimScript("pnpm"), { mode: 0o755 });
  fs.writeFileSync(path.join(real, "pnpm"), '#!/bin/sh\necho "$*"\n', { mode: 0o755 });
  const run = (...args: string[]) =>
    execFileSync(path.join(dir, "pnpm"), args, { env: { PATH: `${dir}:${real}:/usr/bin:/bin` } as unknown as NodeJS.ProcessEnv }).toString().trim();
  assert.equal(run("install"), "install --config.strict-dep-builds=false --config.confirm-modules-purge=false");
  assert.equal(run("run", "dev"), "run dev");
  assert.equal(run("dev", "--port", "4000"), "dev --port 4000");
});

test("an ended one can be taken off the list; a running one cannot", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-repo-"));
  const p = startLocalProcess({ projectId: "p5", repo: "api", label: "API", command: "sleep 30", cwd });
  await wait(200);
  assert.equal(forgetLocalProcess(p.id), false);
  stopLocalProcess(p.id);
  await wait(300);
  assert.equal(forgetLocalProcess(p.id), true);
  assert.equal(listLocalProcesses("p5").length, 0);
  assert.equal(fs.existsSync(p.logPath), false);
});

test("a new run of a repository replaces the ones of it that ended", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-repo-"));
  startLocalProcess({ projectId: "p6", repo: "web", label: "Web", command: "true", cwd });
  await wait(1500);
  assert.equal(listLocalProcesses("p6")[0]?.running, false);
  const b = startLocalProcess({ projectId: "p6", repo: "web", label: "Web", command: "sleep 30", cwd });
  await wait(200);
  assert.deepEqual(listLocalProcesses("p6").map((x) => x.id), [b.id]);
  stopLocalProcess(b.id);
});
