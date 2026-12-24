// The client's view of work teams (spec 43). Fetch only, no Prisma: the inbox
// reads it to name its sections, and the detail sheet to show what a team's bots
// share. With no team installed, the list is empty and nothing changes on screen.

import type { ChannelCapabilities } from "@/lib/bot-channels";
import type { LimitEdit, MembershipProblem } from "@/lib/bot-teams";

export type TeamListItem = {
  id: string;
  name: string;
  tagline: string;
  slug: string;
  channel: string | null;
  channelId: string | null;
  sheetId: string | null;
  measuredOn: string | null;
  bots: number;
};

export type TeamDetail = {
  id: string;
  name: string;
  tagline: string;
  slug: string;
  measuredOn: string | null;
  channel: { id: string; label: string; caps: ChannelCapabilities; note: string; url: string | null } | null;
  /** Whose browser holds the sign-in, when the channel runs in one. */
  channelBot: { id: string; name: string; alone: boolean } | null;
  sheetId: string | null;
  store: { kind: "sheet"; name: string; tabs: { name: string; columns: string[] }[] } | null | undefined;
  limits: {
    sources: { id: string; kind: string; limits: Record<string, unknown> }[];
    channels: { id: string; approval: string; limits: Record<string, unknown>; stop_if?: { replies_in_last: number; equals: number } }[];
  };
  /** The order they work in, by name; empty when there is none. */
  chain: string[];
  bots: {
    id: string;
    name: string;
    role: string | null;
    kind: string;
    /** Set on a project's chat that is a member (D-136). */
    projectId: string | null;
    color: string;
    shape: string;
    skills: string[];
    routines: { id: string; name: string; cron: string; enabled: boolean }[];
  }[];
  today: { source: string; used: number }[];
};

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? res.statusText);
  return (await res.json()) as T;
}

/** What a folder would install, read before anything is written (spec 43). */
export type TeamPreview = {
  team: string;
  tagline: string;
  bots: { name: string; kind: string; role: string | null; skills: string[]; needsComputer: boolean }[];
  skills: string[];
  store: { name: string; tabs: string[] } | null;
  routines: { bot: string; name: string; when: string }[];
  limits: {
    newRowsPerDay?: number;
    maxTouches?: number;
    perProspectPerDay?: number;
    hours?: string;
    stopAfter?: number;
  };
  needs: { channels: string[]; apps: string[]; optional: string[] };
  /** A skill folder it names but does not carry, and the like: worth seeing, not fatal. */
  warnings: string[];
};

export type TeamInstalled = {
  teamId: string;
  bots: { id: string; name: string; kind: string }[];
  skillsAdded: string[];
  skillsKept: string[];
  routines: number;
  notes: string[];
};

/** Read the folder and say what it would do, writing nothing. */
export const previewTeamFolder = (dir: string) =>
  call<TeamPreview>("/api/teams/install", { method: "POST", body: JSON.stringify({ dir, dryRun: true }) });

/** Write it: the bots, their skills and their routines, in one go. */
export const installTeamFolder = (body: { dir: string; channelId?: string | null; sheetId?: string | null }) =>
  call<TeamInstalled>("/api/teams/install", { method: "POST", body: JSON.stringify(body) });

export const getTeams = () => call<TeamListItem[]>("/api/teams");
export const getTeamDetail = (id: string) => call<TeamDetail>(`/api/teams/${id}`);
export const exportTeamUrl = (id: string) => `/api/teams/${id}/export`;

/** Change what the team shares. The server decides what a number may be; the error it answers with is ready to show. */
export const updateTeamLimits = (id: string, edit: LimitEdit) =>
  call<TeamDetail>(`/api/teams/${id}`, { method: "PATCH", body: JSON.stringify(edit) });

/**
 * Undo a team. `bots: "delete"` takes its bots with it, computers and chats
 * included; the default leaves them, ungrouped, where they were.
 */
export const deleteTeam = (id: string, opts?: { bots?: "delete" | "keep" }) =>
  call<{ ok: true; botsDeleted: number }>(`/api/teams/${id}${opts?.bots === "delete" ? "?bots=delete" : ""}`, { method: "DELETE" });

/** A refused move, with the reason as a code the UI says in its own words. */
export class TeamMoveError extends Error {
  constructor(
    message: string,
    readonly problem: MembershipProblem | undefined,
  ) {
    super(message);
  }
}

/** Put a bot in a team, move it, or take it out with `null` (D-136). */
export async function setBotTeam(botId: string, teamId: string | null, opts: { confirmed?: boolean } = {}): Promise<{ teamId: string | null }> {
  const res = await fetch(`/api/bots/${botId}/team`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ teamId, ...(opts.confirmed ? { confirmed: true } : {}) }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new TeamMoveError(body?.error ?? res.statusText, body?.problem);
  return body as { teamId: string | null };
}
