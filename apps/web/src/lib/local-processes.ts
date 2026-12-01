// A project's apps running on this Mac as plain processes (spec 39: the chat's
// Run card). Each command starts detached — its own process group, output to a
// log file — so it outlives a window reload, a closed terminal and a restart
// of Nexus itself. A small registry (data dir/run/processes.json) remembers
// them; a process is "running" while its pid is alive. Viewing one is a
// terminal tailing its log; stopping it signals its whole group.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

import { getConfig } from "@nexux/config";

export type LocalProcess = {
  id: string;
  projectId: string;
  repo: string;
  label: string;
  command: string;
  cwd: string;
  pid: number;
  startedAt: string;
  logPath: string;
  /** Set once it was stopped from here, so an exit reads as "stopped", not "crashed". */
  stoppedAt?: string;
};

export type LocalProcessView = LocalProcess & { running: boolean; url: string | null };

const runDir = () => path.join(getConfig().dataDir, "run");
const registryPath = () => path.join(runDir(), "processes.json");

function readRegistry(): LocalProcess[] {
  try {
    const data = JSON.parse(fs.readFileSync(registryPath(), "utf8")) as unknown;
    return Array.isArray(data) ? (data as LocalProcess[]) : [];
  } catch {
    return [];
  }
}

function writeRegistry(list: LocalProcess[]) {
  fs.mkdirSync(runDir(), { recursive: true });
  const tmp = `${registryPath()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, registryPath());
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists, it is just not ours to signal.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The first local URL a dev server printed ("http://localhost:3002"), from its log's tail. Pure. */
export function firstLocalUrl(log: string): string | null {
  // ANSI colours split URLs in some tools' output.
  const plain = log.replace(/\x1b\[[0-9;]*m/g, "");
  const m = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)?(?:\/[^\s'"]*)?/i.exec(plain);
  return m ? m[0].replace("0.0.0.0", "localhost").replace(/[).,]+$/, "") : null;
}

function logHead(file: string, bytes = 64 * 1024): string {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(bytes);
      const n = fs.readSync(fd, buf, 0, bytes, 0);
      return buf.subarray(0, n).toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

/**
 * Each process with whether it still runs. Ones that ended are kept for a
 * while (so a crash is visible), then dropped from the registry.
 */
export function listLocalProcesses(projectId?: string, keepEndedMs = 30 * 60_000): LocalProcessView[] {
  const now = Date.now();
  const all = readRegistry();
  // An ended one is kept for a while — unless a newer run of the same repo replaced it.
  const replaced = (p: LocalProcess) =>
    all.some((q) => q.id !== p.id && q.projectId === p.projectId && q.repo === p.repo && q.startedAt > p.startedAt);
  const kept = all.filter(
    (p) => isAlive(p.pid) || (!replaced(p) && now - new Date(p.stoppedAt ?? p.startedAt).getTime() < keepEndedMs),
  );
  if (kept.length !== all.length) writeRegistry(kept);
  return kept
    .filter((p) => !projectId || p.projectId === projectId)
    .map((p) => ({ ...p, running: isAlive(p.pid), url: firstLocalUrl(logHead(p.logPath)) }));
}

/** The user's login shell, so PATH has what their terminal has (nvm, bun, Homebrew). */
function loginShell(): string {
  const shell = process.env.SHELL;
  return shell && fs.existsSync(shell) ? shell : "/bin/zsh";
}

// What a terminal of the user's own would have — and nothing of Nexus's: its
// dev server's npm_config_* (nvm refuses to work with npm_config_prefix set),
// NODE_ENV, PORT, and its own DATABASE_URL and secrets, which would shadow the
// app's .env (dotenv never overrides a variable already set). The login shell
// rebuilds the rest from the user's profile.
const PASSED_ENV = ["HOME", "USER", "LOGNAME", "SHELL", "PATH", "TERM", "TMPDIR", "LANG", "SSH_AUTH_SOCK", "__CF_USER_TEXT_ENCODING"];

/** The environment a project's command starts with. Pure. */
export function processEnv(from: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) {
    if (v !== undefined && (PASSED_ENV.includes(k) || k.startsWith("LC_"))) env[k] = v;
  }
  // Not Nexus's own node_modules/.bin (pnpm put them first for its dev server).
  if (env.PATH) env.PATH = env.PATH.split(":").filter((d) => !/node_modules\/\.bin$/.test(d)).join(":");
  env.TERM ??= "xterm-256color";
  env.FORCE_COLOR = "1";
  return env;
}

// pnpm and yarn, wrapped for running unattended. Stand-ins FIRST on PATH:
// each runs the real install when there is one, else fetches it through npx
// (pnpm and yarn ship apart from Node, and Node 25 has no corepack) at the
// repo's pinned version ("packageManager"). pnpm's installing commands get two
// settings, as flags — pnpm 10 ignores confirm-modules-purge from the
// environment, and npm_config_* made npm warn on every call:
//   strict-dep-builds=false     dependencies whose build scripts nobody
//                               approved stay unbuilt instead of failing it;
//   confirm-modules-purge=false it may recreate node_modules without a TTY
//                               to ask on (it aborts otherwise).
const SHIMS: Record<string, { major: string; flags: string }> = {
  pnpm: { major: "10", flags: "--config.strict-dep-builds=false --config.confirm-modules-purge=false" },
  yarn: { major: "1", flags: "" },
};

/** The stand-in script for a package manager. Pure. */
export function shimScript(pm: string): string {
  const { major, flags } = SHIMS[pm]!;
  const version = `\${NEXUX_${pm.toUpperCase()}_VERSION:-${major}}`;
  return [
    "#!/bin/sh",
    `# Nexus: ${pm} for an app run from the chat — the installed one, else through npx.`,
    ...(flags
      ? [`case "$1" in install|i|add|update|up|remove|rm|uninstall|un) c=$1; shift; set -- "$c" ${flags} "$@" ;; esac`]
      : []),
    'self=$(cd "$(dirname "$0")" && pwd)',
    "real=",
    "IFS=:",
    `for d in $PATH; do [ "$d" = "$self" ] && continue; [ -x "$d/${pm}" ] && { real="$d/${pm}"; break; }; done`,
    "unset IFS",
    '[ -n "$real" ] && exec "$real" "$@"',
    `exec npx --yes "${pm}@${version}" "$@"`,
    "",
  ].join("\n");
}

function ensureShims(): string {
  const dir = path.join(runDir(), "bin");
  fs.mkdirSync(dir, { recursive: true });
  for (const pm of Object.keys(SHIMS)) {
    const file = path.join(dir, pm);
    const body = shimScript(pm);
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== body) fs.writeFileSync(file, body, { mode: 0o755 });
  }
  return dir;
}

/** The repo's pinned package manager ("pnpm@9.15.0+sha512…"), as env for the stand-ins. Pure. */
export function pinnedManagerEnv(packageJson: string | null): Record<string, string> {
  try {
    const pm = (JSON.parse(packageJson ?? "") as { packageManager?: unknown }).packageManager;
    const m = typeof pm === "string" ? /^(pnpm|yarn)@(\d[\w.-]*)/.exec(pm) : null;
    return m ? { [`NEXUX_${m[1]!.toUpperCase()}_VERSION`]: m[2]! } : {};
  } catch {
    return {};
  }
}

function readPackageJson(cwd: string): string | null {
  try {
    return fs.readFileSync(path.join(cwd, "package.json"), "utf8");
  } catch {
    return null;
  }
}

export function startLocalProcess(input: { projectId: string; repo: string; label: string; command: string; cwd: string }): LocalProcess {
  if (/[\r\n]/.test(input.command)) throw new Error("One line per command");
  if (!fs.existsSync(input.cwd)) throw new Error(`The folder ${input.cwd} is not on this machine`);
  // One process per repository: a second Run replaces the first, and the
  // ones of it that already ended are forgotten (not a row of "ended").
  for (const p of readRegistry()) {
    if (p.projectId !== input.projectId || p.repo !== input.repo) continue;
    if (isAlive(p.pid)) stopLocalProcess(p.id);
    else forgetLocalProcess(p.id);
  }
  const id = `proc_${randomBytes(6).toString("hex")}`;
  fs.mkdirSync(path.join(runDir(), "logs"), { recursive: true });
  const logPath = path.join(runDir(), "logs", `${id}.log`);
  const out = fs.openSync(logPath, "a");
  fs.writeSync(out, `$ ${input.command}\n`);
  // -l -i: a login, interactive shell reads the same profile files the user's
  // terminal does. Detached: its own session and process group, not tied to
  // this server — it keeps running when Nexus restarts.
  // After the profile has built PATH, so the stand-ins stay first.
  const shims = ensureShims().replace(/'/g, `'\\''`);
  const child = spawn(loginShell(), ["-l", "-i", "-c", `export PATH='${shims}':"$PATH"; ${input.command}`], {
    cwd: input.cwd,
    detached: true,
    stdio: ["ignore", out, out],
    env: {
      ...processEnv(process.env),
      ...pinnedManagerEnv(readPackageJson(input.cwd)),
    } as NodeJS.ProcessEnv,
  });
  fs.closeSync(out);
  child.unref();
  if (!child.pid) throw new Error("Could not start the process");
  const proc: LocalProcess = {
    id,
    projectId: input.projectId,
    repo: input.repo,
    label: input.label,
    command: input.command,
    cwd: input.cwd,
    pid: child.pid,
    startedAt: new Date().toISOString(),
    logPath,
  };
  writeRegistry([...readRegistry(), proc]);
  return proc;
}

/** Stop it and everything it started (its process group): SIGTERM + SIGHUP, then SIGKILL if it lingers. */
export function stopLocalProcess(id: string): boolean {
  const list = readRegistry();
  const proc = list.find((p) => p.id === id);
  if (!proc) return false;
  const signalGroup = (sig: NodeJS.Signals) => {
    try {
      process.kill(-proc.pid, sig);
    } catch {
      try {
        process.kill(proc.pid, sig);
      } catch {
        // already gone
      }
    }
  };
  // An interactive shell ignores SIGTERM; SIGHUP closes it and what it runs.
  signalGroup("SIGTERM");
  signalGroup("SIGHUP");
  setTimeout(() => isAlive(proc.pid) && signalGroup("SIGKILL"), 5000).unref();
  writeRegistry(list.map((p) => (p.id === id ? { ...p, stoppedAt: new Date().toISOString() } : p)));
  return true;
}

/** Drop one that ended from the list, with its log. False while it still runs. */
export function forgetLocalProcess(id: string): boolean {
  const list = readRegistry();
  const proc = list.find((p) => p.id === id);
  if (!proc || isAlive(proc.pid)) return false;
  writeRegistry(list.filter((p) => p.id !== id));
  try {
    fs.unlinkSync(proc.logPath);
  } catch {
    // already gone
  }
  return true;
}

export function getLocalProcess(id: string): LocalProcess | null {
  return readRegistry().find((p) => p.id === id) ?? null;
}
