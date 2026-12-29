/**
 * The phones of a project's Devices tab and of `nexux_device` (spec 45), with
 * the project's folders: a stream starts in the main repository's folder (fnpm
 * runs serve-sim from there), and an app may only be installed from one of them.
 */

import os from "node:os";

import { prisma } from "@nexux/db";
import { expandHome } from "@nexux/storage";

import { DeviceError, runDeviceAction, type DeviceCall } from "@/lib/devices";

export async function projectDeviceContext(projectId: string): Promise<{ roots: string[]; cwd: string }> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { workspacePath: true, repositories: { select: { localPath: true, isMain: true } } },
  });
  if (!project) throw new DeviceError("Project not found", 404);
  const repos = project.repositories.filter((r) => r.localPath);
  const main = repos.find((r) => r.isMain) ?? repos[0];
  const roots = [...repos.map((r) => expandHome(r.localPath!)), ...(project.workspacePath ? [expandHome(project.workspacePath)] : [])];
  return { roots, cwd: main?.localPath ? expandHome(main.localPath) : project.workspacePath ? expandHome(project.workspacePath) : os.homedir() };
}

/** One action, in a project: what the panel and the chat both call. */
export async function deviceAction(call: DeviceCall): Promise<unknown> {
  return runDeviceAction(call, await projectDeviceContext(call.projectId));
}
