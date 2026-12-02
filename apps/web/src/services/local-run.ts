/**
 * Start or stop a repository's command on this Mac (spec 39): what the chat's
 * Run card does when the user taps Run, and what the Nexus chat does itself
 * with nexux_run_local. It runs in the repository's own folder (from the
 * project, never a path from the caller), detached so it outlives Nexus, and
 * shows in the project's Processes tab.
 */

import fs from "node:fs";
import path from "node:path";

import { prisma } from "@nexux/db";
import { expandHome } from "@nexux/storage";

import { fnpmPath, toFnpmCommand } from "@/lib/fnpm";
import { forgetLocalProcess, getLocalProcess, isAlive, startLocalProcess, stopLocalProcess, type LocalProcess } from "@/lib/local-processes";

export class LocalRunError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function startRepoCommand(input: { projectId: string; repo: string; command: string; label?: string }): Promise<LocalProcess> {
  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    select: { repositories: { select: { name: true, localPath: true } } },
  });
  if (!project) throw new LocalRunError("Project not found", 404);
  const folder = project.repositories.find((r) => r.name === input.repo)?.localPath;
  if (!folder) {
    const names = project.repositories.filter((r) => r.localPath).map((r) => r.name);
    throw new LocalRunError(`"${input.repo}" has no folder on this machine${names.length ? `. Repositories with one: ${names.join(", ")}` : ""}`, 400);
  }
  const cwd = expandHome(folder);
  // fnpm is the default for JavaScript repositories when it is installed, even
  // when the caller wrote the repo's own package manager.
  const command = fnpmPath() && fs.existsSync(path.join(cwd, "package.json")) ? toFnpmCommand(input.command) : input.command;
  try {
    return startLocalProcess({ projectId: input.projectId, repo: input.repo, label: input.label || input.repo, command, cwd });
  } catch (err) {
    throw new LocalRunError(err instanceof Error ? err.message : "Could not start it", 400);
  }
}

/** Stop a running process (its whole group), or take an ended one off the list. */
export function stopRepoCommand(projectId: string, processId: string): { stopped: boolean } {
  const proc = getLocalProcess(processId);
  if (!proc || proc.projectId !== projectId) throw new LocalRunError("Not found", 404);
  if (isAlive(proc.pid)) return { stopped: stopLocalProcess(processId) };
  forgetLocalProcess(processId);
  return { stopped: false };
}
