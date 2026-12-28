// fnpm (github.com/ideascoldigital/fnpm) — the default way to install and run
// a JS repository on this Mac (spec 39): it keeps the repo's own lockfile and
// audits packages before they land. Nexus uses it when it is installed.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PMS = ["npm", "pnpm", "yarn", "bun", "deno"] as const;
export type PackageManager = (typeof PMS)[number];

let cached: { at: number; path: string | null } | null = null;

/** Where fnpm is installed, or null: on PATH, or its installer's ~/.local/bin. */
export function fnpmPath(): string | null {
  if (cached && Date.now() - cached.at < 60_000) return cached.path;
  const dirs = [...(process.env.PATH ?? "").split(path.delimiter), path.join(os.homedir(), ".local", "bin")];
  const found = dirs.map((d) => path.join(d, "fnpm")).find((f) => {
    try {
      fs.accessSync(f, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
  cached = { at: Date.now(), path: found ?? null };
  return cached.path;
}

/** "fnpm 0.5.0" / "v0.5.0" → [0, 5, 0], or null. Pure. */
export function parseFnpmVersion(out: string): [number, number, number] | null {
  const m = /\bv?(\d+)\.(\d+)\.(\d+)\b/.exec(out);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Whether a version is at least another. Pure. */
export function versionAtLeast(v: [number, number, number] | null, min: [number, number, number]): boolean {
  if (!v) return false;
  for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i]! > min[i]!;
  return true;
}

let versionCached: { at: number; bin: string; version: [number, number, number] | null } | null = null;

/** The installed fnpm's version (`fnpm --version`), or null; read once a minute. */
export function fnpmVersion(): [number, number, number] | null {
  const bin = fnpmPath();
  if (!bin) return null;
  if (versionCached && versionCached.bin === bin && Date.now() - versionCached.at < 60_000) return versionCached.version;
  let version: [number, number, number] | null = null;
  try {
    version = parseFnpmVersion(execFileSync(bin, ["--version"], { encoding: "utf8", timeout: 5_000 }));
  } catch {
    // Not answering: treated as an old one.
  }
  versionCached = { at: Date.now(), bin, version };
  return version;
}

/**
 * The one-line command that installs and runs a repository's script through
 * fnpm: set it up once (with the repo's own package manager, so its lockfile
 * stays the source of truth), then install and run. Pure.
 */
export function fnpmRunCommand(pm: string, script: string, install = true): string {
  const manager = (PMS as readonly string[]).includes(pm) ? pm : "npm";
  const run = `fnpm run ${script}`;
  return `[ -d .fnpm ] || fnpm setup ${manager}; ${install ? `fnpm install && ${run}` : run}`;
}

// Built-in subcommands, never a package.json script in the short form ("pnpm add").
const BUILTINS = new Set(["add", "remove", "rm", "exec", "dlx", "x", "create", "init", "update", "up", "upgrade", "outdated", "audit", "publish", "link", "ci", "uninstall", "why", "list", "ls", "config", "set", "store", "approve-builds", "rebuild", "install", "i"]);

/**
 * A plain package-manager command from the chat — "pnpm install && pnpm dev",
 * "npm run start:dev", "bun install" — as its fnpm equivalent, so fnpm is the
 * default even when the chat wrote the repo's own manager. Anything else
 * (flags, extra arguments, other tools, already fnpm) comes back unchanged. Pure.
 */
export function toFnpmCommand(command: string): string {
  const parts = command.trim().split(/\s*&&\s*/);
  if (parts.length > 2) return command;
  const pmOf = (s: string) => /^(npm|pnpm|yarn|bun)\b/.exec(s)?.[1] ?? null;
  const pm = pmOf(parts[0]!);
  if (!pm || parts.some((p) => pmOf(p) !== pm)) return command;
  const isInstall = (s: string) => new RegExp(`^${pm}(?: (?:install|i))?$`).test(s) && (s !== pm || pm === "yarn");
  const scriptOf = (s: string) => {
    const m = new RegExp(`^${pm} (?:run (\\S+)|(\\S+))$`).exec(s);
    if (!m) return null;
    const script = m[1] ?? m[2]!;
    if (!/^[\w:.-]+$/.test(script)) return null;
    if (!m[1] && BUILTINS.has(script)) return null;
    return script;
  };
  const setup = `[ -d .fnpm ] || fnpm setup ${pm};`;
  if (parts.length === 1) {
    if (isInstall(parts[0]!)) return `${setup} fnpm install`;
    const script = scriptOf(parts[0]!);
    return script ? fnpmRunCommand(pm, script, false) : command;
  }
  const script = scriptOf(parts[1]!);
  return isInstall(parts[0]!) && script ? fnpmRunCommand(pm, script, true) : command;
}
