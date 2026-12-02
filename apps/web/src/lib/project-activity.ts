/**
 * What is running for a project on this Mac, as the Nexus chat sees it: the
 * processes its Run card started (with their logs) and the terminals open on
 * its folders or its sandboxes (with what they printed). So when the user says
 * "it didn't start", the chat looks instead of asking them to paste the error.
 */

import fs from "node:fs";
import path from "node:path";

import { lastLines, plainOutput, terminalRegistry } from "@nexux/terminal/sessions";

import { listLocalProcesses } from "@/lib/local-processes";

/** The end of a log file, read without loading all of it. */
export function readLogTail(file: string, lines: number, maxBytes = 256 * 1024): string {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, maxBytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      return lastLines(plainOutput(buf.toString("utf8")), lines);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

/** Whether a terminal's cwd belongs to the project: under one of its folders, or into one of its sandboxes. */
export function terminalInProject(cwd: string, folders: string[], sandboxTargets: string[]): boolean {
  if (cwd.startsWith("ssh://") || cwd.startsWith("docker://")) return sandboxTargets.some((t) => t && cwd.includes(t));
  const real = path.resolve(cwd);
  return folders.some((f) => {
    const root = path.resolve(f);
    return real === root || real.startsWith(root + path.sep);
  });
}

export function projectProcesses(projectId: string, opts: { processId?: string; tailLines: number }) {
  const all = listLocalProcesses(projectId);
  const pick = opts.processId ? all.filter((p) => p.id === opts.processId) : all;
  if (opts.processId && !pick.length) return { found: false, processId: opts.processId };
  return pick.map((p) => ({
    id: p.id,
    label: p.label,
    repo: p.repo,
    command: p.command,
    folder: p.cwd,
    status: p.running ? "running" : p.stoppedAt ? "stopped" : "ended",
    startedAt: p.startedAt,
    stoppedAt: p.stoppedAt ?? null,
    url: p.url,
    logFile: p.logPath,
    // A short tail for the list, the long one for a single process.
    output: readLogTail(p.logPath, opts.processId ? opts.tailLines : Math.min(opts.tailLines, 40)),
  }));
}

export function projectTerminals(folders: string[], sandboxTargets: string[], opts: { terminalId?: string; tailLines: number }) {
  const all = [...terminalRegistry().values()].filter((t) => terminalInProject(t.cwd, folders, sandboxTargets));
  const pick = opts.terminalId ? all.filter((t) => t.id === opts.terminalId) : all;
  if (opts.terminalId && !pick.length) return { found: false, terminalId: opts.terminalId };
  return pick.map((t) => ({
    id: t.id,
    where: t.cwd,
    onScreen: t.attached,
    startedAt: t.startedAt,
    output: lastLines(plainOutput(t.output()), opts.terminalId ? opts.tailLines : Math.min(opts.tailLines, 40)),
  }));
}
