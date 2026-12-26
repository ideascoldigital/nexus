// Sandboxes and the apps running on this Mac, as buttons: see what is on and
// pause, resume, destroy (twice to confirm) or stop and start again with a tap.
// Starting something new still needs the app (it needs a command and a place).

import { prisma } from "@nexux/db";

import { getLocalProcess, listLocalProcesses, startLocalProcess, stopLocalProcess } from "./local-processes";
import { requestDestroy, pauseSandbox, resumeSandbox } from "./sandbox-manager";
import { escapeHtml, type ChatScope } from "./telegram";
import type { Button, View } from "./telegram-sessions";

const CLOUD = new Set(["civo", "aws"]);
const LIMIT = 8;
const BACK: Button[] = [{ text: "⬅ Menu", callback_data: "nx:h" }, { text: "🔄 Refresh", callback_data: "nx:b" }];

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const inScope = (scope: ChatScope, projectId: string) => !scope || scope.has(projectId);

/** How long a sandbox has been on, for a button: "<1 h", "5 h", "2 d". Pure. */
export function onFor(since: Date, now = Date.now()): string {
  const h = (now - since.getTime()) / 3_600_000;
  if (h < 1) return "<1 h";
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} d`;
}

/** The button a sandbox gets for what can be done to it. Pure. */
export function sandboxAction(s: { id: string; name: string; provider: string; status: string; createdAt: Date }, now = Date.now()): Button {
  const name = clip(s.name, 22);
  if (CLOUD.has(s.provider)) {
    return s.status === "running"
      ? { text: `🗑 Destroy · ${name} (${onFor(s.createdAt, now)})`, callback_data: `nx:d:${s.id}` }
      : { text: `⏳ ${name} · ${s.status}`, callback_data: "nx:b" };
  }
  if (s.status === "running") return { text: `⏸ Pause · ${name}`, callback_data: `nx:e:${s.id}` };
  if (s.status === "paused") return { text: `▶ Resume · ${name}`, callback_data: `nx:e:${s.id}` };
  return { text: `⏳ ${name} · ${s.status}`, callback_data: "nx:b" };
}

export async function controlsView(scope: ChatScope): Promise<View> {
  const [sandboxes, projects] = await Promise.all([
    prisma.sandbox.findMany({
      where: { status: { notIn: ["destroyed"] }, archived: false, ...(scope ? { projectId: { in: [...scope] } } : {}) },
      orderBy: { createdAt: "desc" },
      take: LIMIT,
      select: { id: true, name: true, provider: true, status: true, createdAt: true, project: { select: { name: true } } },
    }),
    prisma.project.findMany({ select: { id: true, name: true } }),
  ]);
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const procs = listLocalProcesses().filter((p) => inScope(scope, p.projectId)).slice(0, LIMIT);

  const lines: string[] = ["<b>Sandboxes and apps</b>"];
  const keyboard: Button[][] = [];
  if (sandboxes.length === 0) lines.push("", "No sandboxes on.");
  else {
    lines.push("", "🖥 <b>Sandboxes</b>");
    for (const s of sandboxes) {
      lines.push(`${s.status === "running" ? "🟢" : "🟡"} <code>${escapeHtml(s.name)}</code> · ${escapeHtml(s.project.name)} · ${s.provider} · ${s.status}`);
      keyboard.push([sandboxAction(s)]);
    }
  }
  if (procs.length === 0) lines.push("", "No apps started from Nexus on this Mac.");
  else {
    lines.push("", "▶️ <b>Apps on this Mac</b>");
    for (const p of procs) {
      const where = projectName.get(p.projectId) ?? p.repo;
      lines.push(`${p.running ? "🟢" : "⚪️"} <code>${escapeHtml(p.label)}</code> · ${escapeHtml(where)}${p.running && p.url ? ` · ${escapeHtml(p.url)}` : ""}${p.running ? "" : " · stopped"}`);
      keyboard.push([
        p.running
          ? { text: `⏹ Stop · ${clip(p.label, 26)}`, callback_data: `nx:z:${p.id}` }
          : { text: `▶ Start again · ${clip(p.label, 20)}`, callback_data: `nx:r:${p.id}` },
      ]);
    }
  }
  keyboard.push(BACK);
  return { text: lines.join("\n"), keyboard };
}

export type ControlResult = { toast: string; view?: View };

async function sandboxOf(scope: ChatScope, id: string) {
  const s = await prisma.sandbox.findUnique({ where: { id }, select: { id: true, name: true, provider: true, status: true, projectId: true } });
  return s && inScope(scope, s.projectId) ? s : null;
}

/** Pause or resume a local sandbox. */
export async function toggleSandbox(scope: ChatScope, id: string): Promise<ControlResult> {
  const s = await sandboxOf(scope, id);
  if (!s) return { toast: "Sandbox not found." };
  try {
    if (s.status === "running") await pauseSandbox(id);
    else if (s.status === "paused") await resumeSandbox(id);
    else return { toast: `It is ${s.status}.` };
    return { toast: s.status === "running" ? "Paused." : "Resumed.", view: await controlsView(scope) };
  } catch (err) {
    return { toast: err instanceof Error ? err.message.slice(0, 180) : "Could not do that." };
  }
}

/** The "are you sure" a destroy gets: a cloud sandbox costs money until it is gone, and gone is gone. */
export async function destroyConfirmView(scope: ChatScope, id: string): Promise<View | null> {
  const s = await sandboxOf(scope, id);
  if (!s) return null;
  return {
    text: `🗑 Destroy <code>${escapeHtml(s.name)}</code> (${s.provider})?\nIts machine and its disk are deleted and it stops billing. This cannot be undone.`,
    keyboard: [[{ text: "🗑 Yes, destroy it", callback_data: `nx:y:${s.id}` }], [{ text: "✖ Cancel", callback_data: "nx:b" }]],
  };
}

export async function destroySandbox(scope: ChatScope, id: string): Promise<ControlResult> {
  const s = await sandboxOf(scope, id);
  if (!s) return { toast: "Sandbox not found." };
  try {
    await requestDestroy(id);
    return { toast: "Destroying…", view: await controlsView(scope) };
  } catch (err) {
    return { toast: err instanceof Error ? err.message.slice(0, 180) : "Could not destroy it." };
  }
}

export async function stopProcess(scope: ChatScope, id: string): Promise<ControlResult> {
  const p = getLocalProcess(id);
  if (!p || !inScope(scope, p.projectId)) return { toast: "App not found." };
  stopLocalProcess(id);
  return { toast: "Stopped.", view: await controlsView(scope) };
}

export async function restartProcess(scope: ChatScope, id: string): Promise<ControlResult> {
  const p = getLocalProcess(id);
  if (!p || !inScope(scope, p.projectId)) return { toast: "App not found." };
  try {
    startLocalProcess({ projectId: p.projectId, repo: p.repo, label: p.label, command: p.command, cwd: p.cwd });
    return { toast: "Starting…", view: await controlsView(scope) };
  } catch (err) {
    return { toast: err instanceof Error ? err.message.slice(0, 180) : "Could not start it." };
  }
}
