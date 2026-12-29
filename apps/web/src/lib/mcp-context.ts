import { prisma } from "@nexux/db";
import type {
  ActivitySummary,
  CreateProjectInput,
  CreateTaskInput,
  ProjectDetail,
  DockerEndpointSummary,
  LaunchSandboxInput,
  NexuxContext,
  PowerAction,
  ProjectSummary,
  SandboxSummary,
  SeedResetSummary,
  StackValidationSummary,
  TaskSummary,
} from "@nexux/mcp";

import { runBrowserTool } from "@/services/browser-tool";
import { deviceAction } from "@/services/devices";
import { createTask } from "@/lib/task-manager";
import { isPlaceKind } from "@/lib/conversation-places";
import { setProjectDefaultPlace } from "@/services/conversation-places";
import { runDriveTool, type DriveCall } from "@/services/drive-tools";
import { gmailCallSchema, parseCall, runGmailTool, type ToolOutcome } from "@/services/gmail-tools";
import { calendarCallSchema, runCalendarTool } from "@/services/calendar-tools";
import { runSheetsTool, sheetsCallSchema } from "@/services/sheets-tools";
import { callFromBot } from "@/services/run-calls";
import {
  getSandboxReadiness,
  launchSandbox,
  pauseSandbox,
  reconcileLocalSandboxStatuses,
  resumeSandbox,
} from "@/lib/sandbox-manager";
import { describeStack, validateProject } from "@/services/stack-validation";
import { repairProjectStack } from "@/services/stack-repair";
import { DEFAULT_WORKSPACE_ID } from "@/lib/workspace";
import { createProject, BootstrapError, ProjectCreateError } from "@/lib/project-create";
import { isSetupChat, isTeamChat } from "@/lib/bot-groups";
import { parseTeam } from "@/lib/bot-teams";
import type { LimitEdit } from "@/lib/bot-teams";
import { installTeam as installWorkTeam, teamDetail, updateTeamLimits, workspaceName } from "@/services/teams";
import { getActiveWorkspaceId } from "@/lib/workspace";
import { editProjectFile, listProjectDir, readProjectFileLines, writeProjectFile } from "@/lib/project-files";
import { readMailAttachments, saveMailAttachment } from "@/lib/mail-attachments";
import { startRepoCommand, stopRepoCommand } from "@/services/local-run";
import { scanDirectory } from "@/lib/repo-scan";
import { BOOTSTRAP_TEMPLATES } from "@/lib/bootstrap/templates";
import { cloneRepository } from "@/lib/repo-clone";
import { detectAndCache } from "@/lib/stack/detect-cache";
import { getConfig } from "@nexux/config";
import { expandHome } from "@nexux/storage";
import { projectProcesses, projectTerminals } from "@/lib/project-activity";
import path from "node:path";

const GIT_PROVIDERS = ["github", "gitlab", "bitbucket"];

/** Where new projects go by default — the wizard's own suggestion (projects/defaults route). */
const defaultParentPath = () =>
  process.env.NEXUX_ROLE === "host" ? getConfig().workspaceRoot : "~/Projects";

const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "project";

const PROJECT_DETAIL_SELECT = {
  id: true,
  name: true,
  description: true,
  workspacePath: true,
  bootstrapType: true,
  createdAt: true,
  repositories: {
    orderBy: [{ isMain: "desc" as const }, { createdAt: "asc" as const }],
    select: { id: true, name: true, repoUrl: true, localPath: true, isMain: true, cloneStatus: true },
  },
};

function toProjectDetail(p: {
  id: string;
  name: string;
  description: string | null;
  workspacePath: string | null;
  bootstrapType: string | null;
  createdAt: Date;
  repositories: ProjectDetail["repositories"];
}): ProjectDetail {
  return { ...p, createdAt: p.createdAt.toISOString() };
}

/**
 * The host half of the MCP control surface (spec 21): real implementations of
 * everything `@nexux/mcp` is allowed to call. The package holds what the tools
 * are; this holds what they actually reach.
 *
 * Every method here is deliberately thin. `createTask`, `launchSandbox` and
 * the power pair already enforce their own rules — sandbox reachable, not
 * already busy, follow-ups on the same branch — and they are the same
 * functions the board, Telegram and the tasks API go through. Re-checking any
 * of that here would create a fifth place for those rules to drift.
 */

/**
 * MCP requests carry a token, not a cookie, so there is no active workspace to
 * read: `getActiveWorkspaceId()` reads `next/headers` and would throw. Tokens
 * are install-wide (spec 21 leaves per-workspace tokens as an open question),
 * so the surface answers for the default workspace — the one everything
 * created before workspaces lives in, and the one a single-user install has.
 */

const TASK_FIELDS = {
  id: true,
  sandboxId: true,
  featureId: true,
  status: true,
  phase: true,
  prompt: true,
  branch: true,
  prUrl: true,
  createdAt: true,
  finishedAt: true,
  sandbox: { select: { projectId: true } },
} as const;

type TaskRow = {
  id: string;
  sandboxId: string;
  featureId: string | null;
  status: string;
  phase: string | null;
  prompt: string;
  branch: string | null;
  prUrl: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  sandbox: { projectId: string };
};

function toTask(row: TaskRow): TaskSummary {
  return {
    id: row.id,
    projectId: row.sandbox.projectId,
    sandboxId: row.sandboxId,
    featureId: row.featureId,
    status: row.status,
    // The same derivation the ⌘J switcher uses — "needs_input" is a phase, not
    // a column, and a client must not have to know that.
    needsInput: row.phase === "needs_input",
    prompt: row.prompt,
    branch: row.branch,
    prUrl: row.prUrl,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

type SandboxRow = {
  id: string;
  projectId: string;
  name: string;
  status: string;
  provider: string;
  region: string;
  dockerEndpointId: string | null;
  dockerHost: string | null;
  previewUrl: string | null;
  createdAt: Date;
};

/**
 * Where a sandbox runs, in words. A local sandbox on another machine's Docker
 * records that endpoint's name as its region at launch — kept on the row, so
 * it still reads right after the endpoint is renamed or removed.
 */
export function sandboxRunsOn(row: Pick<SandboxRow, "provider" | "region" | "dockerHost">): string {
  if (row.provider === "local") return row.dockerHost ? row.region : "this machine";
  return `${row.provider} ${row.region}`;
}

function toSandbox(row: SandboxRow): SandboxSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    status: row.status,
    provider: row.provider,
    runsOn: sandboxRunsOn(row),
    dockerEndpointId: row.dockerEndpointId,
    previewUrl: row.previewUrl,
    createdAt: row.createdAt.toISOString(),
  };
}

const SANDBOX_FIELDS = {
  id: true,
  projectId: true,
  name: true,
  status: true,
  provider: true,
  region: true,
  dockerEndpointId: true,
  dockerHost: true,
  previewUrl: true,
  createdAt: true,
} as const;

/** How many finished runs to carry — the activity route's own limit. */
const RECENT_LIMIT = 12;

export type McpContextOptions = {
  /** The workspace the caller acts in; API tokens are install-wide and get the default one. */
  workspaceId?: string;
  /** Told about each project created through this context (the Nexus chat follows it). */
  onProjectCreated?: (projectId: string) => void;
  /**
   * Asked before anything that costs money (a cloud sandbox). Returns null when
   * the user already approved exactly this, else the id of a pending approval
   * the chat shows as a confirm card. Without it (API tokens), no gate: the
   * token's scope is the consent.
   */
  confirm?: (action: { key: string; summary: string }) => string | null;
  /** Told about each sandbox launched through this context (the chat follows it). */
  onSandboxLaunched?: (sandboxId: string) => void;
  /**
   * The Nexus chat this context serves (its bot row): Google Drive (spec 41)
   * uses the accounts whose access list allows it. API tokens have none.
   */
  botId?: string;
};

/** Thrown when an action waits for the user's tap on a confirm card. */
export class NeedsConfirmation extends Error {
  constructor(readonly actionId: string, readonly summary: string) {
    super(
      `Needs the user's confirmation (it costs money): ${summary}. Do not retry yet. End your reply with a confirm card ` +
        `\`\`\`confirm {"actionId": "${actionId}", "title": "<short title>", "detail": "<what it creates and that it costs money until destroyed>"}\`\`\` ` +
        "and wait. When the user confirms, call the same tool again with the same arguments.",
    );
    this.name = "NeedsConfirmation";
  }
}

export function createMcpContext(opts: McpContextOptions = {}): NexuxContext {
  const workspaceId = opts.workspaceId ?? DEFAULT_WORKSPACE_ID;
  /**
   * Refuses a project outside this workspace, the same way every other method
   * here scopes its query. A read tool that skipped it would answer questions
   * about a project the token cannot otherwise see.
   */
  const assertProject = async (projectId: string) => {
    const project = await prisma.project.findFirst({
      where: { id: projectId, workspaceId },
      select: { id: true },
    });
    if (!project) throw new Error("Project not found");
  };

  const projectDetail = async (projectId: string): Promise<ProjectDetail | null> => {
    const p = await prisma.project.findFirst({
      where: { id: projectId, workspaceId },
      select: PROJECT_DETAIL_SELECT,
    });
    return p ? toProjectDetail(p) : null;
  };

  /** The repository's folder, by name or id, within this workspace's project. */
  const repoRoot = async (projectId: string, repository: string): Promise<string> => {
    const project = await prisma.project.findFirst({
      where: { id: projectId, workspaceId },
      select: { repositories: { select: { id: true, name: true, localPath: true } } },
    });
    if (!project) throw new Error("Project not found");
    const repo = project.repositories.find((r) => r.id === repository || r.name === repository);
    if (!repo) throw new Error(`No repository "${repository}" in this project`);
    if (!repo.localPath) throw new Error(`"${repo.name}" has no folder on this machine yet`);
    return expandHome(repo.localPath);
  };

  return {
    getProject: projectDetail,
    /**
     * A team built by talking has no folder, so the file arrives as text and the
     * folder is assembled here. `dryRun` is the gate: the user agrees to what
     * this answers, and only then is anything written (spec 43, D-125).
     */
    async installTeam(input) {
      const { parsed, errors } = parseTeam(input.md);
      if (!parsed) throw new Error(`That TEAM.md does not parse: ${errors.join("; ")}`);
      const team = parsed.team;
      const idle = team.bots.filter((b) => !b.role && !b.instructions.trim()).map((b) => b.name);
      if (idle.length) throw new Error(`These bots have no job: ${idle.join(", ")}. Give each one a \`role\`.`);
      const wanted = new Set(team.bots.flatMap((b) => b.skills));
      const skills = input.skills.filter((s) => wanted.has(s.name));
      const warnings = [...wanted]
        .filter((name) => !skills.some((s) => s.name === name))
        .map((name) => `The team names the skill "${name}" but it did not travel with it`);
      const folder = { parsed, skills: skills.map((s) => ({ name: s.name, description: "", body: s.body })) };
      if (input.dryRun) {
        return {
          team: team.name,
          bots: team.bots.map((b) => ({ name: b.name, kind: b.kind, role: b.role ?? null })),
          skills: skills.map((s) => s.name),
          routines: team.bots.reduce((n, b) => n + b.routines.length, 0),
          ...(team.chain?.length ? { chain: team.chain } : {}),
          notes: [],
          warnings,
        };
      }
      const workspaceId = await getActiveWorkspaceId();
      const done = await installWorkTeam({
        folder,
        workspaceId,
        channelId: input.channelId ?? null,
        sheetId: input.sheetId ?? null,
        workspaceName: await workspaceName(workspaceId),
      });
      // The chat that built the team joins it and takes its name (D-127). It
      // was a "New team" left loose at the top of the inbox once its one job
      // was done; as a member it is where you talk to the team about itself.
      const builder = opts.botId
        ? await prisma.bot.findUnique({ where: { id: opts.botId }, select: { kind: true, teamId: true, projectId: true } })
        : null;
      // Only a chat that belongs to nothing yet: a project's chat installing a
      // team stays the project's, under its own name.
      if (opts.botId && builder && isSetupChat(builder)) {
        await prisma.bot.update({
          where: { id: opts.botId },
          data: { teamId: done.teamId, name: team.name, role: `Looks after ${team.name}` },
        });
      }
      return {
        teamId: done.teamId,
        team: team.name,
        bots: done.bots,
        skills: done.skillsAdded,
        routines: done.routines,
        notes: done.notes,
        warnings,
      };
    },
    async updateTeam(input) {
      // In a team's own chat the team is the one this bot belongs to: a chat
      // that looks after a team should not have to name it, and naming someone
      // else's would be reaching past what it looks after.
      // Only the team's own chat: a project's chat that is a member (D-136) is a
      // teammate, and names the team like any other caller.
      const caller = opts.botId
        ? await prisma.bot.findUnique({ where: { id: opts.botId }, select: { kind: true, teamId: true, projectId: true } })
        : null;
      const own = caller && isTeamChat(caller) ? caller.teamId : null;
      const teamId = input.teamId ?? own;
      if (!teamId) throw new Error("Which team? This chat does not belong to one, so it needs a teamId.");
      if (own && input.teamId && input.teamId !== own) {
        throw new Error("This chat looks after its own team; it cannot change another one.");
      }
      const team = await prisma.botTeam.findUnique({ where: { id: teamId }, select: { name: true } });
      if (!team) throw new Error("Team not found");

      const before = await teamDetail(teamId);
      const { teamId: _ignored, ...edit } = input;
      const result = await updateTeamLimits(teamId, edit as LimitEdit);
      if (!result.ok) throw new Error(result.errors.join("; "));
      const after = await teamDetail(teamId);

      // Read back what moved, not what was asked for: the host clamps, and a
      // bot that reports the request would tell the user a number that is not
      // the one in force.
      const applied: string[] = [];
      const say = (label: string, from: unknown, to: unknown) => {
        if (from !== to) applied.push(`${label}: ${from ?? "none"} → ${to ?? "none"}`);
      };
      const limitsOf = (d: Awaited<ReturnType<typeof teamDetail>>) => ({
        rows: d?.limits.sources[0]?.limits?.new_rows_per_day,
        touches: d?.limits.channels[0]?.limits?.max_touches,
        perDay: d?.limits.channels[0]?.limits?.per_prospect_per_day,
        hours: d?.limits.channels[0]?.limits?.hours,
        pause: d?.limits.channels[0]?.limits?.pause_between_actions,
        stop: d?.limits.channels[0]?.stop_if?.replies_in_last,
        chain: d?.chain.join(" → ") || undefined,
      });
      const a = limitsOf(before);
      const b = limitsOf(after);
      say("new rows a day", a.rows, b.rows);
      say("touches per prospect", a.touches, b.touches);
      say("touches a day each", a.perDay, b.perDay);
      say("hours", a.hours, b.hours);
      say("pause between messages", a.pause, b.pause);
      say("stops after", a.stop, b.stop);
      say("work order", a.chain, b.chain);
      return { team: team.name, applied };
    },
    async localProcesses(projectId: string, processId?: string, tailLines = 200) {
      await assertProject(projectId);
      return projectProcesses(projectId, { processId, tailLines });
    },
    // Commands on this Mac: only the Nexus chat, never an API token.
    async runLocal(input) {
      if (!opts.botId) throw new Error("Running commands on this Mac is only available in the Nexus chat.");
      await assertProject(input.projectId);
      const p = await startRepoCommand(input);
      return { processId: p.id, pid: p.pid, label: p.label, command: p.command, message: "Started. It shows in the project's Processes tab." };
    },
    // The integrated browser, driven through Nexus's own page (D-142): only the Nexus chat.
    async browser(call) {
      if (!opts.botId) throw new Error("The integrated browser is only available in the Nexus chat.");
      await assertProject(call.projectId);
      return runBrowserTool(call);
    },
    // A phone on this Mac (spec 45): only the Nexus chat, like the browser.
    async device(call) {
      if (!opts.botId) throw new Error("The phones on this Mac are only available in the Nexus chat.");
      await assertProject(call.projectId);
      return deviceAction(call);
    },
    async stopLocal(projectId: string, processId: string) {
      if (!opts.botId) throw new Error("Stopping processes on this Mac is only available in the Nexus chat.");
      await assertProject(projectId);
      return stopRepoCommand(projectId, processId);
    },
    async terminals(projectId: string, terminalId?: string, tailLines = 200) {
      const p = await prisma.project.findFirst({
        where: { id: projectId, workspaceId },
        select: {
          workspacePath: true,
          repositories: { select: { localPath: true } },
          sandboxes: { select: { instanceId: true, publicIp: true } },
        },
      });
      if (!p) throw new Error("Project not found");
      const folders = [p.workspacePath, ...p.repositories.map((r) => r.localPath)].filter((f): f is string => !!f).map(expandHome);
      const targets = p.sandboxes.flatMap((s) => [s.instanceId, s.publicIp]).filter((t): t is string => !!t);
      return projectTerminals(folders, targets, { terminalId, tailLines });
    },

    async listProjectFiles(projectId: string, repository: string, dir: string) {
      return listProjectDir(await repoRoot(projectId, repository), dir);
    },

    async readProjectFile(projectId: string, repository: string, file: string, offset?: number, limit?: number) {
      return readProjectFileLines(await repoRoot(projectId, repository), file, offset, limit);
    },

    async writeProjectFile(projectId: string, repository: string, file: string, content: string) {
      return writeProjectFile(await repoRoot(projectId, repository), file, content);
    },

    async editProjectFile(projectId: string, repository: string, file: string, oldText: string, newText: string, all?: boolean) {
      return editProjectFile(await repoRoot(projectId, repository), file, oldText, newText, all);
    },

    async drive(call) {
      if (!opts.botId) throw new Error("Google Drive is only available in the Nexus chat.");
      // The tools hand over text; uploads from a disk are a bot's (it has one).
      if (!["accounts", "search", "read", "create_folder", "create_file"].includes(call.tool)) {
        throw new Error(`Unknown Drive tool: ${call.tool}`);
      }
      const out = await runDriveTool(opts.botId, call as unknown as DriveCall);
      if (!out.ok) throw new Error(out.error);
      return out.result;
    },

    async gmail(call) {
      if (!opts.botId) throw new Error("Gmail is only available in the Nexus chat.");
      // The chat names files on this Mac; the Gmail tools take their bytes.
      if ((call.tool === "draft" || call.tool === "send") && call.attachments !== undefined) {
        const files = await readMailAttachments(call.attachments);
        if (typeof files === "string") throw new Error(files);
        call = { ...call, attachments: files };
      }
      const parsed = parseCall(gmailCallSchema, call, "gmail");
      const result = resultOf(parsed.ok ? await runGmailTool(opts.botId, parsed.call) : parsed);
      // An attachment comes back as bytes; the chat gets a file it can Read.
      if (parsed.ok && parsed.call.tool === "attachment") {
        return saveMailAttachment(result as Parameters<typeof saveMailAttachment>[0]);
      }
      return result;
    },

    async calendar(call) {
      if (!opts.botId) throw new Error("Google Calendar is only available in the Nexus chat.");
      const parsed = parseCall(calendarCallSchema, call, "calendar");
      return resultOf(parsed.ok ? await runCalendarTool(opts.botId, parsed.call) : parsed);
    },

    async sheets(call) {
      if (!opts.botId) throw new Error("Google Sheets is only available in the Nexus chat.");
      const parsed = parseCall(sheetsCallSchema, call, "sheets");
      return resultOf(parsed.ok ? await runSheetsTool(opts.botId, parsed.call) : parsed);
    },

    async callMe(message: string) {
      if (!opts.botId) throw new Error("Phone calls are only available in the Nexus chat.");
      const out = await callFromBot(opts.botId, message);
      if (!out.ok) throw new Error(out.error);
      return { calling: true };
    },

    async scanDirectory(directory: string) {
      return scanDirectory(directory);
    },

    async listBootstrapTypes() {
      return {
        types: BOOTSTRAP_TEMPLATES.map((t) => ({ key: t.key, name: t.name, tagline: t.tagline })),
        // Same default the wizard offers (projects/defaults route).
        defaultParentPath: defaultParentPath(),
      };
    },

    async listGitCredentials() {
      // Name and provider only: the token stays in Nexus, and a clone looks
      // it up by id on its own side.
      return prisma.cloudCredential.findMany({
        where: { workspaceId, provider: { in: GIT_PROVIDERS } },
        orderBy: { createdAt: "asc" },
        select: { id: true, name: true, provider: true },
      });
    },

    async createProject(input: CreateProjectInput): Promise<ProjectDetail> {
      // A Git URL with nowhere to live cannot be cloned: give it a folder
      // under the project's (the wizard asks; a conversation should not have to).
      const base = input.workspacePath ?? path.join(defaultParentPath(), slugify(input.name));
      const repositories = input.repositories?.map((r) =>
        r.localPath ? r : { ...r, localPath: path.join(base, slugify(r.name)) },
      );
      const withFolder = repositories?.some((r, i) => r !== input.repositories![i])
        ? { ...input, workspacePath: input.workspacePath ?? base, repositories }
        : input;
      try {
        const created = await createProject(
          { ...withFolder, repositories: withFolder.repositories?.map((r) => ({ ...r, localPath: r.localPath && expandHome(r.localPath) })) },
          workspaceId,
        );
        opts.onProjectCreated?.(created.id);
        return (await projectDetail(created.id))!;
      } catch (err) {
        // The caller's mistake (a bad folder, an unknown credential): said as
        // such, not as a server failure.
        if (err instanceof BootstrapError || err instanceof ProjectCreateError) throw new Error(err.message);
        throw err;
      }
    },

    async cloneRepositories(projectId: string): Promise<ProjectDetail> {
      await assertProject(projectId);
      const repos = await prisma.repository.findMany({
        where: { projectId, cloneStatus: { in: ["pending", "error"] } },
        orderBy: [{ isMain: "desc" }, { createdAt: "asc" }],
        select: { id: true },
      });
      // A clone can take minutes; a tool call must not. Each one marks its
      // row cloning → ready | error, which nexux_get_project reports.
      if (repos.length) {
        await prisma.repository.updateMany({
          where: { id: { in: repos.map((r) => r.id) } },
          data: { cloneStatus: "cloning" },
        });
        void (async () => {
          for (const r of repos) {
            await cloneRepository(r.id).catch((err) =>
              console.warn("[mcp] clone failed:", err instanceof Error ? err.message : err),
            );
          }
        })();
      }
      return (await projectDetail(projectId))!;
    },

    async detectStack(projectId: string) {
      await assertProject(projectId);
      const repos = await prisma.repository.findMany({
        where: { projectId },
        orderBy: [{ isMain: "desc" }, { createdAt: "asc" }],
        select: { id: true, name: true, localPath: true, cloneStatus: true },
      });
      const out = [];
      for (const repo of repos) {
        if (!repo.localPath || repo.cloneStatus !== "ready") {
          out.push({ repository: repo.name, skipped: `not checked out (${repo.cloneStatus})` });
          continue;
        }
        try {
          const d = await detectAndCache({ id: repo.id, localPath: repo.localPath });
          // What a conversation can use. Example env *values* stay out: a
          // committed example file sometimes holds a real key.
          out.push({
            repository: repo.name,
            packageManager: d.packageManager,
            commands: d.suggestedCommands,
            ports: d.suggestedPorts,
            dockerfile: d.hasDockerfile ? (d.dockerfilePath ?? true) : false,
            compose: d.hasCompose ? (d.composePath ?? true) : false,
            makeTargets: d.makeTargets ?? [],
            scripts: d.scripts,
            envKeys: d.envExampleKeys,
            notes: d.notes ?? [],
          });
        } catch (err) {
          out.push({ repository: repo.name, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return { repositories: out };
    },

    async listProjects(): Promise<ProjectSummary[]> {
      const projects = await prisma.project.findMany({
        where: { workspaceId },
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, createdAt: true },
      });
      return projects.map((p) => ({
        id: p.id,
        name: p.name,
        createdAt: p.createdAt.toISOString(),
      }));
    },

    async getActivity(): Promise<ActivitySummary> {
      const inWorkspace = { sandbox: { project: { workspaceId } } };

      const [active, recent, idle] = await Promise.all([
        // Oldest first: something that has been waiting on an answer is the
        // thing to act on, and recency would bury it under whatever started
        // last. Same ordering as the switcher, for the same reason.
        prisma.sandboxTask.findMany({
          where: { ...inWorkspace, status: { in: ["running", "queued"] } },
          orderBy: { updatedAt: "asc" },
          select: TASK_FIELDS,
        }),
        prisma.sandboxTask.findMany({
          where: { ...inWorkspace, status: { in: ["completed", "error"] } },
          orderBy: { finishedAt: "desc" },
          take: RECENT_LIMIT,
          select: TASK_FIELDS,
        }),
        prisma.sandbox.findMany({
          where: {
            project: { workspaceId },
            archived: false,
            status: "running",
            tasks: { none: { status: { in: ["running", "queued"] } } },
          },
          orderBy: { createdAt: "desc" },
          select: SANDBOX_FIELDS,
        }),
      ]);

      const tasks = active.map(toTask);
      return {
        // A blocked run is not counted as running: it holds a slot and looks
        // busy while nothing at all is happening in it.
        blocked: tasks.filter((t) => t.needsInput),
        running: tasks.filter((t) => !t.needsInput && t.status === "running"),
        queued: tasks.filter((t) => !t.needsInput && t.status === "queued"),
        recentlyFinished: recent.map(toTask),
        idleSandboxes: idle.map(toSandbox),
      };
    },

    async listSandboxes(projectId: string): Promise<SandboxSummary[]> {
      // A container can die without the status column being written (OOM,
      // Docker restart), so reconcile first — otherwise a dead box is reported
      // as running and a task is dispatched at it.
      await reconcileLocalSandboxStatuses(projectId).catch(() => undefined);

      const sandboxes = await prisma.sandbox.findMany({
        where: { projectId, project: { workspaceId }, archived: false },
        orderBy: { createdAt: "desc" },
        select: SANDBOX_FIELDS,
      });
      return sandboxes.map(toSandbox);
    },

    async listDockerEndpoints(): Promise<DockerEndpointSummary[]> {
      const endpoints = await prisma.dockerEndpoint.findMany({
        orderBy: { name: "asc" },
      });
      return endpoints.map((e) => {
        const check = e.sandboxCheck as { status?: string } | null;
        return {
          id: e.id,
          name: e.name,
          host: e.host,
          arch: e.arch,
          memTotalMb: e.memTotalMb,
          sandboxReady: check?.status ? check.status !== "fail" : null,
        };
      });
    },

    async sandboxOptions(projectId: string) {
      await assertProject(projectId);
      const [readiness, endpoints, config, sandboxes] = await Promise.all([
        getSandboxReadiness(),
        this.listDockerEndpoints(),
        prisma.sandboxConfig.findUnique({
          where: { projectId },
          select: { provider: true, region: true, size: true, dockerEndpointId: true },
        }),
        this.listSandboxes(projectId),
      ]);
      return {
        local: { available: readiness.dockerInstalled },
        dockerEndpoints: endpoints,
        cloud: {
          civo: readiness.hasCivoToken,
          aws: readiness.hasAwsCredentials,
          terraformInstalled: readiness.terraformInstalled,
        },
        saved: config,
        sandboxes,
      };
    },

    async setConversationPlace(input: { projectId: string; place: string; dockerEndpoint?: string }) {
      await assertProject(input.projectId);
      if (!isPlaceKind(input.place)) throw new Error("`place` must be host, sandbox, civo or aws");
      const endpointId = input.place === "sandbox" ? ((await resolveEndpointArg(input.dockerEndpoint)) ?? null) : null;
      await setProjectDefaultPlace(input.projectId, { kind: input.place, endpointId });
      return { ok: true, place: input.place, dockerEndpointId: endpointId };
    },

    async getTask(taskId: string): Promise<TaskSummary | null> {
      const task = await prisma.sandboxTask.findFirst({
        where: { id: taskId, sandbox: { project: { workspaceId } } },
        select: TASK_FIELDS,
      });
      return task ? toTask(task) : null;
    },

    async getTaskLogs(taskId: string, tailLines = 200): Promise<string | null> {
      const task = await prisma.sandboxTask.findFirst({
        where: { id: taskId, sandbox: { project: { workspaceId } } },
        select: { log: true },
      });
      if (!task) return null;
      const lines = task.log.split("\n");
      return lines.slice(-tailLines).join("\n");
    },

    async createTask(input: CreateTaskInput): Promise<TaskSummary> {
      const task = await createTask({
        projectId: input.projectId,
        sandboxId: input.sandboxId,
        prompt: input.prompt,
        featureId: input.featureId ?? null,
        followUpOf: input.followUpOf ?? null,
      });
      // createTask returns the row without the sandbox relation toTask reads.
      return toTask({ ...task, sandbox: { projectId: input.projectId } });
    },

    async launchSandbox(input: LaunchSandboxInput): Promise<SandboxSummary> {
      const project = await prisma.project.findFirst({
        where: { id: input.projectId, workspaceId },
        select: { id: true, name: true, sandboxConfig: { select: { provider: true, region: true, size: true } } },
      });
      if (!project) throw new Error("Project not found");
      // A cloud machine costs money: the chat asks first (spec 39).
      const effective = input.provider ?? (project.sandboxConfig?.provider === "aws" || project.sandboxConfig?.provider === "local" ? project.sandboxConfig.provider : "civo");
      if (opts.confirm && effective !== "local") {
        const where = `${effective.toUpperCase()} ${project.sandboxConfig?.region ?? (effective === "aws" ? "us-east-1" : "NYC1")}, ${project.sandboxConfig?.size ?? "default size"}`;
        const summary = `launch a ${effective} sandbox for "${project.name}" (${where})`;
        const pending = opts.confirm({ key: JSON.stringify(["launch", input.projectId, effective, input.name ?? null]), summary });
        if (pending) throw new NeedsConfirmation(pending, summary);
      }

      // Which providers an install accepts depends on its credentials, so the
      // value is validated here rather than in the package's tool definition.
      if (
        input.provider &&
        !["civo", "aws", "local"].includes(input.provider)
      ) {
        throw new Error("provider must be one of: civo, aws, local");
      }

      const dockerEndpointId = await resolveEndpointArg(input.dockerEndpoint);
      const sandbox = await launchSandbox(
        input.projectId,
        input.provider as "civo" | "aws" | "local" | undefined,
        input.name,
        dockerEndpointId,
      ).catch(async (err: unknown) => {
        // The launcher's own wording sends people to Settings; the chat has a
        // card for it, and repeated the wording instead of using the card.
        const message = err instanceof Error ? err.message : String(err);
        if (!/Missing: .*git token/.test(message)) throw err;
        const repos = await prisma.repository.findMany({ where: { projectId: input.projectId }, select: { repoUrl: true } });
        const provider = repos.some((r) => r.repoUrl && !/github\.com/i.test(r.repoUrl)) && !repos.some((r) => /github\.com/i.test(r.repoUrl ?? ""))
          ? "gitlab"
          : "github";
        throw new Error(
          `No ${provider === "github" ? "GitHub" : "GitLab"} token is saved, so the repositories cannot be cloned. ` +
            `Do not send the user to Settings or ask for a GITHUB_TOKEN env var: say in one line that it needs a token that can read these repositories, ` +
            `then end your reply with the add-credential card: \`\`\`add-credential\n{"provider": "${provider}"}\n\`\`\`. ` +
            `When the user says it is saved, launch again.`,
        );
      });
      opts.onSandboxLaunched?.(sandbox.id);
      return toSandbox(sandbox);
    },

    async validateStack(projectId: string): Promise<StackValidationSummary> {
      await assertProject(projectId);
      const result = await validateProject(projectId);
      return {
        ok: result.ok,
        findings: result.findings,
        // Trimmed to what a caller can act on: the whole step list is mostly
        // green apt installs, and a tool answer that has to be paged through
        // is one nobody reads to the end of.
        observed: result.observed
          ? {
              sandboxName: result.observed.sandboxName,
              provisionedAt: result.observed.provisionedAt,
              booted: result.observed.booted,
              failed: result.observed.failed.map((s) => ({
                step: s.step,
                exitCode: s.exitCode,
                durationMs: s.durationMs,
                ...(s.tail ? { tail: s.tail } : {}),
              })),
              ...(result.observed.unavailable
                ? { unavailable: result.observed.unavailable }
                : {}),
            }
          : null,
      };
    },

    async describeStack(projectId: string): Promise<unknown> {
      await assertProject(projectId);
      return describeStack(projectId);
    },

    async repairStack(projectId: string, maxRounds?: number): Promise<unknown> {
      await assertProject(projectId);
      return repairProjectStack(projectId, { maxRounds });
    },

    async resetSandboxData(sandboxId: string, service?: string): Promise<SeedResetSummary> {
      const owned = await prisma.sandbox.findFirst({
        where: { id: sandboxId, project: { workspaceId } },
        select: { id: true },
      });
      if (!owned) throw new Error("Sandbox not found");
      const { resetSandboxData } = await import("@/lib/seed/reset");
      const res = await resetSandboxData(sandboxId, { service });
      // The log stays out: it is long, and the per-service messages say what a
      // caller can act on.
      return { ok: res.ok, services: res.services, setup: res.setup };
    },

    async powerSandbox(
      sandboxId: string,
      action: PowerAction,
    ): Promise<SandboxSummary> {
      const owned = await prisma.sandbox.findFirst({
        where: { id: sandboxId, project: { workspaceId } },
        select: { id: true },
      });
      if (!owned) throw new Error("Sandbox not found");

      const sandbox =
        action === "pause"
          ? await pauseSandbox(sandboxId)
          : await resumeSandbox(sandboxId);
      return toSandbox(sandbox);
    },
  };
}

/**
 * `dockerEndpoint` as a caller gives it — an id, a name, or "this-machine" —
 * as launchSandbox takes it: undefined (the project's saved choice), null
 * (this machine) or an id. A name is what a person or an agent remembers; an
 * unknown one is refused rather than quietly launched somewhere else.
 */
export async function resolveEndpointArg(
  value: string | undefined,
): Promise<string | null | undefined> {
  const v = value?.trim();
  if (!v) return undefined;
  if (v === "this-machine") return null;
  const endpoint = await prisma.dockerEndpoint.findFirst({
    where: { OR: [{ id: v }, { name: v }] },
    select: { id: true },
  });
  if (!endpoint) {
    throw new Error(
      `No Docker endpoint "${v}" — see nexux_list_docker_endpoints, or pass "this-machine".`,
    );
  }
  return endpoint.id;
}

/** A tool's answer, or its error thrown for the MCP layer to hand back to the model. */
function resultOf(out: ToolOutcome | { ok: false; error: string }): unknown {
  if (!out.ok) throw new Error(out.error);
  return out.result;
}
