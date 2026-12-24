// A conversation's git worktree on this Mac (spec 44): made on its first
// message, removed when it is done and clean. Only git, no database, so it is
// tested on a real repository.

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const git = (dir: string, args: string[]) =>
  execFileAsync("git", ["-C", dir, ...args], { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });

type Tree = { worktreePath: string | null; branch: string | null };

export async function isGitRepo(dir: string): Promise<boolean> {
  try {
    const { stdout } = await git(dir, ["rev-parse", "--is-inside-work-tree"]);
    return stdout.trim() === "true";
  } catch {
    return false;
  }
}

/** The worktree on disk: made on the first message, and again after a done conversation was reopened. */
export async function ensureWorktree(conv: Tree, checkout: string): Promise<string> {
  const dir = conv.worktreePath!;
  if (fs.existsSync(path.join(dir, ".git"))) return dir;
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  await git(checkout, ["worktree", "prune"]).catch(() => undefined);
  const exists = await git(checkout, ["rev-parse", "--verify", "--quiet", `refs/heads/${conv.branch}`])
    .then(() => true)
    .catch(() => false);
  await git(checkout, exists ? ["worktree", "add", dir, conv.branch!] : ["worktree", "add", "-b", conv.branch!, dir, "HEAD"]);
  return dir;
}

/** Removes the worktree when nothing in it is uncommitted; its branch always stays. Says whether it went. */
export async function releaseWorktree(conv: Pick<Tree, "worktreePath">): Promise<boolean> {
  const dir = conv.worktreePath;
  if (!dir || !fs.existsSync(dir)) return true;
  try {
    const { stdout } = await git(dir, ["status", "--porcelain"]);
    if (stdout.trim()) return false;
    await git(dir, ["worktree", "remove", dir]);
    return true;
  } catch (err) {
    console.warn("[conversations] could not remove the worktree:", err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * What would stay behind on this Mac if the conversation left it: uncommitted
 * changes, or commits only its branch has. Null when nothing.
 */
export async function worktreeUnshared(dir: string, branch: string | null): Promise<"uncommitted" | "unpushed" | null> {
  if (!fs.existsSync(dir)) return null;
  const { stdout: status } = await git(dir, ["status", "--porcelain"]);
  if (status.trim()) return "uncommitted";
  if (!branch) return null;
  // Its own commits: on its branch, on no remote and on no other local branch
  // (the user's unpushed commits on theirs are not its to push).
  const { stdout: own } = await git(dir, [
    "rev-list", "HEAD", "--not", `--exclude=${branch}`, "--branches", "--remotes",
  ]);
  return own.trim() ? "unpushed" : null;
}
