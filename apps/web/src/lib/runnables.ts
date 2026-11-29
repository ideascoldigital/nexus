// What a project's repositories can run on this Mac (spec 39): read from each
// one's own files — package.json scripts (with its package manager, from the
// lockfile), go.mod, Cargo.toml — so the project card can offer a Run button
// without asking the chat. Commands go through the same Run path as the
// chat's card (fnpm when installed).

import fs from "node:fs";
import path from "node:path";

export type Runnable = {
  repo: string;
  /** "dev", "start", "go run"… */
  name: string;
  command: string;
  /** Starts the app itself (a dev server, a start script) — shown first; the rest are behind "more". */
  primary: boolean;
};

const PRIMARY = /^(dev|start|serve|preview|storybook|watch)(:|$)/;
const NEVER = /^(pre|post)|^(prepare|install)$/;

/** The package manager a JS repository uses, from its lockfile. Pure over the file list. */
export function packageManagerOf(files: string[]): "pnpm" | "yarn" | "bun" | "npm" {
  if (files.includes("pnpm-lock.yaml")) return "pnpm";
  if (files.includes("yarn.lock")) return "yarn";
  if (files.includes("bun.lockb") || files.includes("bun.lock")) return "bun";
  return "npm";
}

/** A repository's runnables, from its file names and package.json. Pure. */
export function runnablesOf(repo: string, files: string[], packageJson: string | null): Runnable[] {
  const out: Runnable[] = [];
  if (packageJson) {
    let scripts: Record<string, unknown> = {};
    try {
      scripts = ((JSON.parse(packageJson) as { scripts?: Record<string, unknown> }).scripts ?? {}) as Record<string, unknown>;
    } catch {
      // unreadable: nothing to offer
    }
    const pm = packageManagerOf(files);
    const names = Object.keys(scripts).filter((s) => typeof scripts[s] === "string" && !NEVER.test(s) && /^[\w:.-]+$/.test(s));
    const installed = files.includes("node_modules");
    for (const name of names) {
      const run = pm === "npm" ? `npm run ${name}` : `${pm} ${name}`;
      out.push({ repo, name, command: installed ? run : `${pm} install && ${run}`, primary: PRIMARY.test(name) });
    }
    out.sort((a, b) => Number(b.primary) - Number(a.primary) || rank(a.name) - rank(b.name));
  }
  if (files.includes("go.mod") && !out.length) out.push({ repo, name: "go run", command: "go run .", primary: true });
  if (files.includes("Cargo.toml") && !out.length) out.push({ repo, name: "cargo run", command: "cargo run", primary: true });
  return out;
}

// dev before start before the rest, then alphabetical.
const ORDER = ["dev", "start", "serve", "preview"];
const rank = (name: string) => {
  const i = ORDER.indexOf(name);
  return i === -1 ? ORDER.length : i;
};

/** Read a repository folder and list what it can run. */
export function readRunnables(repo: string, folder: string): Runnable[] {
  let files: string[];
  try {
    files = fs.readdirSync(folder);
  } catch {
    return [];
  }
  let pkg: string | null = null;
  if (files.includes("package.json")) {
    try {
      pkg = fs.readFileSync(path.join(folder, "package.json"), "utf8");
    } catch {
      pkg = null;
    }
  }
  return runnablesOf(repo, files, pkg);
}
