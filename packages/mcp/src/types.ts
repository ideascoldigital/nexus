/**
 * The MCP control surface's vocabulary (spec 21).
 *
 * Nothing in this package imports Prisma, Next, or anything else from the web
 * app: a tool receives a `NexuxContext` and may only call what that interface
 * exposes. That is what lets the same tools run in-process behind
 * `/api/mcp` today and behind a published stdio binary later, and it is also
 * what makes the scope check enforceable — a tool that could reach the
 * database directly could reach every table regardless of its scopes.
 */

import type { DeviceCall } from "./tools/device";

/** Scope names, duplicated deliberately — see `SCOPES` below. */
export const SCOPES = [
  "projects:read",
  "projects:write",
  "files:read",
  "files:write",
  "tasks:read",
  "tasks:write",
  "sandboxes:read",
  "sandboxes:write",
  "drive:read",
  "drive:write",
  "gmail:read",
  "gmail:write",
  "calendar:read",
  "calendar:write",
  "sheets:read",
  "sheets:write",
  "calls:write",
  "teams:write",
] as const;

export type Scope = (typeof SCOPES)[number];

// The web app has its own copy of this list (`lib/api-scopes.ts`) because it
// must not import a package to render a settings checkbox, and this package
// must not import the app. `scopes.test.ts` in apps/web asserts the two agree,
// so the duplication cannot drift silently.

export type InstallTeamInput = {
  /** A TEAM.md: front matter plus the README body, exactly as the portable file. */
  md: string;
  /** The skills it names, as text — they travel with the team or it hands over nothing. */
  skills: { name: string; body: string }[];
  /** The user's pick, not the team's: a channel id (whatsapp-web, telegram-web, simplifybot, gmail). */
  channelId?: string;
  /** A spreadsheet they already have, when the team keeps a store. */
  sheetId?: string;
  /** Say what it would write and write nothing. */
  dryRun?: boolean;
};

export type InstallTeamResult = {
  teamId?: string;
  team: string;
  bots: { id?: string; name: string; kind: string; role?: string | null }[];
  skills: string[];
  routines: number;
  /** The order the bots work in, when the team has one. */
  chain?: string[];
  notes: string[];
  /** Problems worth showing the user: a skill the file names but did not travel. */
  warnings: string[];
};

/**
 * Changing what a team shares, from the chat that looks after it (D-127).
 *
 * The same few numbers the detail sheet edits, and no more: nothing a bot owns
 * — a job, an instruction, a routine — is editable here, so there is never a
 * second place to change it. What this cannot do is as deliberate as what it
 * can: the breaker has a floor and approval has no switch, and both refusals
 * live in the host, not in this description.
 */
export type UpdateTeamInput = {
  /** Leave it out in a team's own chat: it changes the team it belongs to. */
  teamId?: string;
  /** New rows a day, on the source that feeds the team. */
  newRowsPerDay?: number;
  /** Touches per prospect, in all. */
  maxTouches?: number;
  /** Touches per prospect in one day. */
  perProspectPerDay?: number;
  /** "08:00-12:00", or null for any time of day. */
  hours?: string | null;
  /** The wait between one message and the next, like "5m" or "3-6m"; null to spread them over the hours. */
  pause?: string | null;
  /** Messages in a row with no reply before the channel stops. */
  stopAfter?: number;
  /** The order the bots work in, by name; empty for none. */
  chain?: string[];
  /** Which channel or source, when the team has more than one. */
  channelId?: string;
  sourceId?: string;
};

export type UpdateTeamResult = {
  team: string;
  /** What changed, one short line each, ready to read back to the user. */
  applied: string[];
};

export type ProjectSummary = {
  id: string;
  name: string;
  createdAt: string;
};

export type SandboxSummary = {
  id: string;
  projectId: string;
  name: string;
  status: string;
  provider: string;
  /**
   * Where it runs, in words: "this machine", a Docker endpoint's name (spec
   * 26), or the cloud region. A caller choosing where to send work needs to
   * tell a container on the LAN box from one on this laptop.
   */
  runsOn: string;
  /** The Docker endpoint a local sandbox runs on; null = this machine / cloud. */
  dockerEndpointId: string | null;
  previewUrl: string | null;
  createdAt: string;
};

/** Another machine's Docker that local sandboxes can run on (spec 26). */
export type DockerEndpointSummary = {
  id: string;
  name: string;
  host: string;
  arch: string | null;
  memTotalMb: number | null;
  /**
   * The last "can this host a sandbox" check (spec 28): true all green, false
   * something failed, null never checked.
   */
  sandboxReady: boolean | null;
};

export type TaskSummary = {
  id: string;
  projectId: string;
  sandboxId: string;
  featureId: string | null;
  status: string;
  /** True while the run is stopped waiting for a human answer. */
  needsInput: boolean;
  prompt: string;
  branch: string | null;
  prUrl: string | null;
  createdAt: string;
  finishedAt: string | null;
};

/** What is happening right now, the same shape the ⌘J switcher reads. */
export type ActivitySummary = {
  blocked: TaskSummary[];
  running: TaskSummary[];
  queued: TaskSummary[];
  recentlyFinished: TaskSummary[];
  idleSandboxes: SandboxSummary[];
};

export type CreateTaskInput = {
  projectId: string;
  sandboxId: string;
  prompt: string;
  featureId?: string | null;
  followUpOf?: string | null;
};

export type LaunchSandboxInput = {
  projectId: string;
  /** Omitted lets the host apply the project's configured default. */
  provider?: string;
  name?: string;
  /**
   * Local sandboxes only: a Docker endpoint's id or name, or "this-machine".
   * Omitted lets the host apply the project's saved choice.
   */
  dockerEndpoint?: string;
};

/** What a seed reset did (spec 29 phase 3). */
export type SeedResetSummary = {
  ok: boolean;
  services: Array<{ service: string; ok: boolean; message: string }>;
  setup: { ok: boolean; failed: string[] } | null;
};

export type PowerAction = "pause" | "resume";

/** A git repository found under a folder on the Nexus machine. */
export type ScannedRepo = { name: string; localPath: string; hasGit: boolean };

/** A kind of project an idea can be bootstrapped as. */
export type BootstrapType = { key: string; name: string; tagline: string };

/** A saved git credential, by name only — its secret never leaves Nexus. */
export type GitCredentialSummary = { id: string; name: string; provider: string };

export type NewRepositoryInput = {
  name: string;
  repoUrl?: string;
  localPath?: string;
  isMain?: boolean;
  gitCredentialId?: string;
};

export type CreateProjectInput = {
  name: string;
  description?: string;
  /** A scanned folder: the parent of the repos. */
  workspacePath?: string;
  repositories?: NewRepositoryInput[];
  /** An idea: scaffold a fresh folder of this type under parentPath. */
  bootstrap?: { type: string; parentPath: string };
};

export type RepositorySummary = {
  id: string;
  name: string;
  repoUrl: string | null;
  localPath: string | null;
  isMain: boolean;
  /** pending | cloning | ready | error */
  cloneStatus: string;
};

export type ProjectDetail = ProjectSummary & {
  description: string | null;
  workspacePath: string | null;
  bootstrapType: string | null;
  repositories: RepositorySummary[];
};

/** Where a project's sandbox can run on this install, and what it is set to now. */
export type SandboxOptions = {
  /** Docker on this machine answers (free; runs here). */
  local: { available: boolean };
  /** Other machines' Docker (free; spec 26). */
  dockerEndpoints: DockerEndpointSummary[];
  /** Cloud providers with a saved credential and terraform installed (cost money). */
  cloud: { civo: boolean; aws: boolean; terraformInstalled: boolean };
  /** The project's saved sandbox settings, or null when it has none yet. */
  saved: { provider: string; region: string; size: string; dockerEndpointId: string | null } | null;
  /** Its sandboxes right now. */
  sandboxes: SandboxSummary[];
};

/**
 * Everything a tool is allowed to do. The host implements this; the package
 * only calls it. Adding a capability here is a deliberate widening of what any
 * token can ever reach, which is the point of it being one small interface
 * rather than a database handle.
 */
export type NexuxContext = {
  listProjects(): Promise<ProjectSummary[]>;
  /** A project with its repositories and where each one's clone stands. */
  /**
   * Install a work team (spec 43) from the file Nexus wrote with the user, not
   * from a folder on disk: a team built by talking has no folder, and asking
   * for a path would be asking them to be the file system. With `dryRun` it
   * answers what it would write and writes nothing.
   */
  installTeam(input: InstallTeamInput): Promise<InstallTeamResult>;
  /** Changes the numbers a team shares; refuses what the sheet refuses. */
  updateTeam(input: UpdateTeamInput): Promise<UpdateTeamResult>;

  getProject(projectId: string): Promise<ProjectDetail | null>;
  /** Git repositories under a folder on the Nexus machine; null if not a folder. */
  scanDirectory(directory: string): Promise<{ directory: string; repos: ScannedRepo[] } | null>;
  /** What an idea can be bootstrapped as, and where new ones go by default. */
  listBootstrapTypes(): Promise<{ types: BootstrapType[]; defaultParentPath: string }>;
  listGitCredentials(): Promise<GitCredentialSummary[]>;
  /** Writes: a project row, and for an idea a scaffolded folder on disk. */
  createProject(input: CreateProjectInput): Promise<ProjectDetail>;
  /** Starts cloning the repositories that are not checked out yet; returns at once. */
  cloneRepositories(projectId: string): Promise<ProjectDetail>;
  /** Reads each checked-out repo and records what it runs on (languages, commands, ports). */
  detectStack(projectId: string): Promise<unknown>;
  /** One folder of a project's repository (secret files marked, never read). */
  listProjectFiles(projectId: string, repository: string, dir: string): Promise<unknown>;
  /** A text file inside a project's repository; refuses secrets and paths outside it. */
  readProjectFile(projectId: string, repository: string, file: string, offset?: number, limit?: number): Promise<unknown>;
  /** Create or overwrite a text file inside a project's repository (never a secret, never outside it). */
  writeProjectFile(projectId: string, repository: string, file: string, content: string): Promise<unknown>;
  /** Replace exact text in a file inside a project's repository. */
  editProjectFile(
    projectId: string,
    repository: string,
    file: string,
    oldText: string,
    newText: string,
    all?: boolean,
  ): Promise<unknown>;
  /**
   * Spec 41 — Google Drive, as the caller (the Nexus chat) may use it: the
   * accounts its access list allows. `call.tool` is one of accounts, search,
   * read, create_folder, create_file. Refuses outside a chat that has a bot.
   */
  drive(call: Record<string, unknown> & { tool: string }): Promise<unknown>;
  /** Gmail, as the caller (the Nexus chat) may use it (spec 34). Validated on Nexus's side. */
  gmail(call: Record<string, unknown> & { tool: string }): Promise<unknown>;
  /** Google Calendar, as the caller (the Nexus chat) may use it (spec 36). Validated on Nexus's side. */
  calendar(call: Record<string, unknown> & { tool: string }): Promise<unknown>;
  /** Google Sheets, as the caller (the Nexus chat) may use it (spec 42). Validated on Nexus's side. */
  sheets(call: Record<string, unknown> & { tool: string }): Promise<unknown>;
  /** Phone the user with the caller's voice agent (D-123). Refuses outside a chat that has a bot. */
  callMe(message: string): Promise<unknown>;
  getActivity(): Promise<ActivitySummary>;
  /** The processes the project's Run card started on this Mac, each with its output (the tail of its log). */
  localProcesses(projectId: string, processId?: string, tailLines?: number): Promise<unknown>;
  /** The terminals open on the project's folders or sandboxes, each with what it printed. */
  terminals(projectId: string, terminalId?: string, tailLines?: number): Promise<unknown>;
  /** Start a repository's long-running command on this Mac, in the Processes tab. Only the Nexus chat. */
  runLocal(input: { projectId: string; repo: string; command: string; label?: string }): Promise<unknown>;
  /** Drive the integrated browser (the Preview panel, desktop app). Only the Nexus chat. */
  browser(call: {
    projectId: string;
    action: "status" | "open" | "snapshot" | "click" | "type" | "eval" | "reload" | "back";
    url?: string;
    profile?: string;
    ref?: number;
    selector?: string;
    text?: string;
    target?: string;
    script?: string;
    submit?: boolean;
  }): Promise<unknown>;
  /** A phone on this Mac — an iOS simulator — to try or test a mobile app on (spec 45). Only the Nexus chat. */
  device(call: DeviceCall): Promise<unknown>;
  /** Stop one of those processes. Only the Nexus chat. */
  stopLocal(projectId: string, processId: string): Promise<unknown>;
  listSandboxes(projectId: string): Promise<SandboxSummary[]>;
  listDockerEndpoints(): Promise<DockerEndpointSummary[]>;
  sandboxOptions(projectId: string): Promise<SandboxOptions>;
  /** Where the project chat's new conversations work by default (spec 44). */
  setConversationPlace(input: { projectId: string; place: string; dockerEndpoint?: string }): Promise<unknown>;
  getTask(taskId: string): Promise<TaskSummary | null>;
  getTaskLogs(taskId: string, tailLines?: number): Promise<string | null>;
  createTask(input: CreateTaskInput): Promise<TaskSummary>;
  launchSandbox(input: LaunchSandboxInput): Promise<SandboxSummary>;
  powerSandbox(sandboxId: string, action: PowerAction): Promise<SandboxSummary>;
  /**
   * Spec 29 — empty a running sandbox's seeded databases, restore the
   * project's seeds, re-run the repos' install step. Destroys whatever the
   * sandbox wrote to those databases; hence the write scope.
   */
  resetSandboxData(sandboxId: string, service?: string): Promise<SeedResetSummary>;
  /** Spec 24 piece 4 — would this project's stack boot, and did it last time? */
  validateStack(projectId: string): Promise<StackValidationSummary>;
  /** The stack graph, for a caller deciding what to change. */
  describeStack(projectId: string): Promise<unknown>;
  /**
   * Spec 25 piece 2 — validate, patch, re-validate, up to a few rounds.
   *
   * Writes: it changes the project's stack definition and runs validations
   * that may provision a container. Hence the write scope, unlike the read
   * pair above.
   */
  repairStack(projectId: string, maxRounds?: number): Promise<unknown>;
};

/** One thing wrong with a stack definition (spec 24 piece 4). */
export type StackFinding = {
  rule: string;
  severity: "error" | "warning" | "info";
  nodeId: string | null;
  nodeName: string | null;
  message: string;
  fix?: string;
};

/** One step a real bootstrap recorded. */
export type StackStep = {
  step: string;
  exitCode: number;
  durationMs: number;
  /** Last lines of the step's own output, on a failure that carries them. */
  tail?: string;
};

export type StackValidationSummary = {
  /** The static checks passed — no errors. Says nothing about booting. */
  ok: boolean;
  findings: StackFinding[];
  /**
   * What the project's most recent sandbox actually recorded, when one is
   * reachable. `booted` is null when no app declared a port to probe, which is
   * a different answer from "the app failed to start".
   */
  observed: {
    sandboxName: string;
    provisionedAt: string;
    booted: boolean | null;
    failed: StackStep[];
    unavailable?: string;
  } | null;
};

/** JSON Schema for a tool's arguments, as MCP sends it to the client. */
export type JsonSchema = {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
};

export type ToolDefinition<Args = Record<string, unknown>> = {
  name: string;
  description: string;
  /** Every tool declares exactly one scope — see `registry.ts`. */
  scope: Scope;
  inputSchema: JsonSchema;
  /**
   * Narrows the raw JSON arguments a client sent, or throws `ToolInputError`.
   * Hand-written rather than schema-derived: the package carries no validation
   * dependency, and the checks a tool actually needs are few.
   */
  parse(raw: unknown): Args;
  run(ctx: NexuxContext, args: Args): Promise<unknown>;
};

/** Bad arguments from the client — a 400, not a crash. */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

/** The caller lacks the scope a tool declares — a 403, and never a hint. */
export class ScopeError extends Error {
  constructor(readonly required: Scope) {
    super(`This token is missing the ${required} scope`);
    this.name = "ScopeError";
  }
}
