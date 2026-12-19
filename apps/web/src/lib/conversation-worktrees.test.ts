import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ensureWorktree, releaseWorktree, worktreeUnshared } from "./conversation-worktrees";

// The decisions are tested in lib/bot-conversations.test.ts; here, what git
// does with a conversation's worktree, on a real repository.
function repo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-conv-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { env, stdio: "pipe" });
  run("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  run("add", ".");
  run("commit", "-qm", "first");
  return dir;
}
const branchOf = (dir: string) => execFileSync("git", ["-C", dir, "branch", "--show-current"]).toString().trim();

test("a worktree is made on its own branch, and the checkout stays where it was", async () => {
  const checkout = repo();
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nexux-wt-")), "c1");
  const conv = { worktreePath: dir, branch: "nexus/x-c1" };
  assert.equal(await ensureWorktree(conv, checkout), dir);
  assert.equal(branchOf(dir), "nexus/x-c1");
  assert.equal(branchOf(checkout), "main");
  // Asking again changes nothing.
  assert.equal(await ensureWorktree(conv, checkout), dir);
});

test("a clean worktree goes when the conversation is done; its branch stays and comes back on reopen", async () => {
  const checkout = repo();
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nexux-wt-")), "c2");
  const conv = { worktreePath: dir, branch: "nexus/y-c2" };
  await ensureWorktree(conv, checkout);
  assert.equal(await releaseWorktree(conv), true);
  assert.equal(fs.existsSync(dir), false);
  assert.match(execFileSync("git", ["-C", checkout, "branch"]).toString(), /nexus\/y-c2/);
  await ensureWorktree(conv, checkout);
  assert.equal(branchOf(dir), "nexus/y-c2");
});

test("uncommitted work keeps the worktree", async () => {
  const checkout = repo();
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nexux-wt-")), "c3");
  const conv = { worktreePath: dir, branch: "nexus/z-c3" };
  await ensureWorktree(conv, checkout);
  fs.writeFileSync(path.join(dir, "wip.txt"), "half done\n");
  assert.equal(await releaseWorktree(conv), false);
  assert.equal(fs.existsSync(path.join(dir, "wip.txt")), true);
});

test("leaving this Mac: uncommitted work, then its own unpushed commits, would stay behind", async () => {
  const checkout = repo();
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nexux-wt-")), "c4");
  const conv = { worktreePath: dir, branch: "nexus/w-c4" };
  await ensureWorktree(conv, checkout);
  // Fresh from the checkout's branch: nothing of its own yet.
  assert.equal(await worktreeUnshared(dir, conv.branch), null);
  fs.writeFileSync(path.join(dir, "wip.txt"), "half done\n");
  assert.equal(await worktreeUnshared(dir, conv.branch), "uncommitted");
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["-C", dir, "add", "."], { env });
  execFileSync("git", ["-C", dir, "commit", "-qm", "wip"], { env });
  assert.equal(await worktreeUnshared(dir, conv.branch), "unpushed");
});
