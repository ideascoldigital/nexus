// Client fetchers for /api/bots (spec 31).

import type { MailDraft } from "@/lib/bot-mail";
import type { TouchDraft } from "@/lib/bot-touch";
import type { BotShape } from "@/lib/bot-shapes";
import type { ConversationState } from "@/lib/bot-conversations";
import type { Place, PlaceOption } from "@/lib/conversation-places";

export type BotActivity = "off" | "starting" | "idle" | "working" | "error";

export type Bot = {
  id: string;
  /** The workspace it is on (D-87); set from the active one at creation. */
  workspaceId: string;
  name: string;
  role: string | null;
  instructions: string;
  color: string;
  shape: BotShape;
  model: string | null;
  effort: string | null;
  /** Its own MCP servers (Claude Code's native mcpServers shape), or null. */
  mcpServers: Record<string, Record<string, unknown>> | null;
  claudeCredentialId: string | null;
  /** The Docker endpoint its computers run on; null = this machine (D-85). */
  dockerEndpointId: string | null;
  idleMinutes: number;
  /** When the user last cleared this conversation (spec 37); the chat marks it. */
  contextClearedAt: string | null;
  /**
   * "bot", "nexus" for the Nexus chat (spec 39), or "assistant" for a team's
   * teammate that answers at once with no computer (spec 43).
   */
  kind: "bot" | "nexus" | "assistant";
  /** The team it came from (spec 43); null for a bot made by hand. */
  teamId: string | null;
  /** The project a Nexus chat belongs to; null on the "New project" chat. */
  projectId: string | null;
  /** Since when it is deactivated: kept, out of the inbox, routines paused. Null = active. */
  disabledAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type BotListItem = Bot & {
  activity: BotActivity;
  /** A run is queued or running. */
  busy: boolean;
  lastActivityAt: string | null;
  /** Latest message, one line — the chat-list preview. */
  preview: string | null;
  previewAt: string | null;
  needsInput: boolean;
  /** A project's chat (spec 44): its conversations, open ones first; null on every other bot. */
  conversations: BotConversation[] | null;
};

/** One of a project chat's conversations, as the inbox shows it (services/bot-conversations). */
export type BotConversation = {
  id: string;
  /** null = untitled: the chat's first conversation, from before there were several. */
  title: string | null;
  groupName: string | null;
  branch: string | null;
  worktree: boolean;
  port: number | null;
  /** Where it works: host | sandbox | civo | aws. */
  place: string;
  dockerEndpointId: string | null;
  sandboxId: string | null;
  state: ConversationState;
  runs: number;
  settledAt: string | null;
  lastReadAt: string | null;
  lastActivityAt: string;
  createdAt: string;
};

export type BotStep = { app: string; action: string; detail: string | null };

/** A helper the bot started for a piece of the work (bot-view's botSubagents). */
export type BotSubagent = {
  id: string;
  type: string;
  description: string;
  status: "running" | "done" | "failed" | "stopped";
  summary: string | null;
  steps: BotStep[];
};

export type BotSession = {
  id: string;
  status: "starting" | "ready" | "stopped" | "error";
  error: string | null;
  /** Bare embedded screen, view-only until control is handed over (postMessage). */
  vncUrl: string | null;
  /** Full noVNC with clipboard and extra keys, for a new tab. */
  vncFullUrl: string | null;
  /** Boot progress while `starting` (image build step, waiting for the desktop). */
  progress: string | null;
  /** The desktop's pixel size; the screen is scaled to fit whatever box it is in. */
  screen: { width: number; height: number };
  /** Which machine this computer is on — where its files and sign-ins live. */
  runsOn: { kind: "local" | "remote"; label: string };
  createdAt: string;
  stoppedAt: string | null;
  lastActivityAt: string;
};

export type BotRun = {
  id: string;
  sessionId: string;
  prompt: string;
  status: "queued" | "running" | "completed" | "error" | "canceled";
  result: string | null;
  needsInput: boolean;
  error: string | null;
  costUsd: number | null;
  durationMs: number | null;
  createdAt: string;
  finishedAt: string | null;
  logTail: string | null;
  steps: BotStep[];
  /** Subagents it ran, each with its own steps; empty for most replies. */
  subagents?: BotSubagent[];
  /** JSON MailState: what you did with each email card in the reply. */
  mailState: string | null;
  /** What you did with each touch card in this reply (spec 43). */
  touchState: string | null;
};

export type BotRoutine = {
  id: string;
  botId: string;
  name: string;
  prompt: string;
  cron: string;
  /** The schedule in words: "Every Monday around 8:00 AM". */
  label: string;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
};

export type BotRoutineInput = { name: string; prompt: string; cron: string; enabled?: boolean };

/** A teammate's side of a handoff, threaded under the sender's message. */
export type BotThreadReply = {
  id: string;
  botId: string;
  sourceRunId: string;
  status: BotRun["status"];
  text: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

/** A teammate's reply whose cards still wait for you, shown in the team's chat (spec 43). */
export type BotApproval = {
  bot: Pick<Bot, "id" | "name" | "color" | "shape">;
  run: BotRun;
  /** The runs its cards were handed to, so each card follows its own. */
  sendRuns: BotRun[];
};

export type BotFeed = {
  bot: Bot;
  session: BotSession | null;
  runs: BotRun[];
  routines: BotRoutine[];
  threads: BotThreadReply[];
  /** Only on a team's chat; empty elsewhere. */
  approvals?: BotApproval[];
  /** The conversation shown, on a project's chat (spec 44). */
  conversationId?: string | null;
};

export type BotInput = {
  name: string;
  role?: string | null;
  instructions?: string;
  color?: string;
  shape?: BotShape;
  model?: string | null;
  effort?: string | null;
  idleMinutes?: number;
  /** null = this machine; a change applies to the bot's next computer. */
  dockerEndpointId?: string | null;
  mcpServers?: Record<string, Record<string, unknown>> | null;
};

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (body as { error?: unknown }).error;
    throw new Error(typeof err === "string" ? err : `Request failed (${res.status})`);
  }
  return body as T;
}

export const getBots = () => call<BotListItem[]>("/api/bots");

/** `kind: "nexus"` makes a project chat (spec 39) instead of an assistant with a computer. */
export const createBot = (input: Partial<BotInput> & { kind?: "bot" | "nexus"; intent?: "project" | "team" }) =>
  call<Bot>("/api/bots", { method: "POST", body: JSON.stringify(input) });

export const updateBot = (id: string, input: Partial<BotInput> & { disabled?: boolean }) =>
  call<Bot>(`/api/bots/${id}`, { method: "PATCH", body: JSON.stringify(input) });

export const deleteBot = (id: string) => call<{ ok: true }>(`/api/bots/${id}`, { method: "DELETE" });

export const getBotFeed = (id: string, conversationId?: string | null) =>
  call<BotFeed>(`/api/bots/${id}/runs${conversationId ? `?conversation=${encodeURIComponent(conversationId)}` : ""}`);

export const sendBotPrompt = (id: string, prompt: string, conversationId?: string | null) =>
  call<BotRun>(`/api/bots/${id}/runs`, { method: "POST", body: JSON.stringify({ prompt, conversationId: conversationId ?? null }) });

// ---- A project chat's conversations (spec 44) -------------------------------------

export const createConversation = (botId: string, input: { title?: string; groupName?: string | null } = {}) =>
  call<{ id: string }>(`/api/bots/${botId}/conversations`, { method: "POST", body: JSON.stringify(input) });

export const updateConversation = (
  botId: string,
  id: string,
  input: { title?: string; groupName?: string | null; settled?: boolean; read?: true; place?: Place },
) =>
  call<{ ok: true; worktreeKept: boolean; moved: { from: string; to: string } | null }>(`/api/bots/${botId}/conversations/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });

export const deleteConversation = (botId: string, id: string) =>
  call<{ ok: true }>(`/api/bots/${botId}/conversations/${id}`, { method: "DELETE" });

export const settleFinishedConversations = (botId: string) =>
  call<{ settled: string[] }>(`/api/bots/${botId}/conversations/settle-finished`, { method: "POST" });

export type { Place, PlaceOption };

export const getPlaces = (botId: string) => call<{ options: PlaceOption[]; default: Place }>(`/api/bots/${botId}/places`);

export const setDefaultPlace = (botId: string, place: Place) =>
  call<{ ok: true }>(`/api/bots/${botId}/places`, { method: "PATCH", body: JSON.stringify({ default: place }) });

/** Attach a file to the next message: stored in Nexus, linked from the message. */
export async function uploadBotFile(id: string, file: File): Promise<{ url: string; name: string; size: number }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/bots/${id}/uploads`, { method: "POST", body: form });
  const body = (await res.json().catch(() => ({}))) as { error?: unknown; url?: string; name?: string; size?: number };
  if (!res.ok) throw new Error(typeof body.error === "string" ? body.error : `Upload failed (${res.status})`);
  return body as { url: string; name: string; size: number };
}

/** Act on an email card in a reply: send it (or save a Gmail draft) as edited, or discard it. */
export const actOnBotMail = (
  id: string,
  runId: string,
  body: { index: number; action: "send" | "draft" | "discard"; mail?: MailDraft },
) => call<{ ok: true }>(`/api/bots/${id}/runs/${runId}/mail`, { method: "POST", body: JSON.stringify(body) });

/** What one approval of a batch does, or would do with `preview` (spec 43). */
export type MailBatchPlan = {
  count: number;
  /** Milliseconds between one and the next. */
  everyMs: number;
  firstAt: string;
  lastAt: string;
  spillsToTomorrow: boolean;
  /** The channel's window, when it has one. */
  hours?: string;
};

/**
 * Approve several emails at once (spec 43). Nothing leaves in this call: each is
 * given its turn and the tick hands them over one at a time. With `preview` the
 * plan comes back and nothing is written.
 */
export const approveBotMailBatch = (
  id: string,
  runId: string,
  body: { action: "send" | "draft"; items: { index: number; mail: MailDraft }[]; preview?: boolean },
) => call<{ ok: true } & MailBatchPlan>(`/api/bots/${id}/runs/${runId}/mail`, { method: "POST", body: JSON.stringify(body) });

/**
 * Approve several touches of one reply at once (D-126). Nothing leaves in this
 * call: each gets its turn at the channel's pace and the tick hands them to the
 * bot one at a time. With `preview` the plan comes back and nothing is written.
 */
export const approveBotTouchBatch = (
  id: string,
  runId: string,
  body: { items: { index: number; touch: TouchDraft }[]; preview?: boolean },
) =>
  call<{ ok: true } & MailBatchPlan>(`/api/bots/${id}/runs/${runId}/touch`, {
    method: "POST",
    body: JSON.stringify({ action: "send", ...body }),
  });

/** Approve or discard a touch card (spec 43). The tap is this call, not chat text. */
export const actOnBotTouch = (
  id: string,
  runId: string,
  body: { index: number; action: "send" | "discard"; touch?: TouchDraft },
) => call<{ ok: true }>(`/api/bots/${id}/runs/${runId}/touch`, { method: "POST", body: JSON.stringify(body) });

export const cancelBotRun = (id: string, runId: string) =>
  call<{ ok: true }>(`/api/bots/${id}/runs/${runId}`, { method: "DELETE" });

export const startBotComputer = (id: string) =>
  call<BotSession>(`/api/bots/${id}/session`, { method: "POST" });

export const stopBotComputer = (id: string) =>
  call<{ ok: true }>(`/api/bots/${id}/session`, { method: "DELETE" });

/** A fresh computer now: the chat stays, queued prompts move over, running work stops. */
export const restartBotComputer = (id: string) =>
  call<BotSession>(`/api/bots/${id}/session/restart`, { method: "POST" });

/** The bot forgets the conversation so far; the messages and its computer stay. */
export const clearBotContext = (id: string) =>
  call<{ clearedAt: string }>(`/api/bots/${id}/context`, { method: "DELETE" });

/** Delete the conversation itself: messages, handed-over files, and the memory. */
export const deleteBotConversation = (id: string) =>
  call<{ ok: true; deleted: number }>(`/api/bots/${id}/runs`, { method: "DELETE" });

export type BotMcpServerStatus = {
  name: string;
  kind: "stdio" | "http" | "sse";
  /** A vault secret it needs that this bot cannot use — it is not loaded at all. */
  missingSecret: string | null;
  /**
   * What it said when asked, from inside the computer: `needs-auth` is the one
   * to act on (Sign in). `asleep` means nothing was asked, `not-checked` that
   * asking would cost more than it is worth (a stdio command's first run).
   */
  state: "connected" | "needs-auth" | "failed" | "unknown" | "asleep" | "not-checked";
  detail: string | null;
};

export const getBotMcpServers = (id: string) =>
  call<{ servers: BotMcpServerStatus[] }>(`/api/bots/${id}/mcp`);

/** Opens the server's OAuth sign-in on the bot's screen; the user approves it there. */
export const signInBotMcp = (id: string, server: string) =>
  call<{ ok: true }>(`/api/bots/${id}/mcp/login`, { method: "POST", body: JSON.stringify({ server }) });

/** Keeps the computer awake while its screen is open. */
export const touchBotComputer = (id: string, driving = false) =>
  call<{ ok: boolean; pageMoved?: { from: string; to: string; title?: string } | null }>(`/api/bots/${id}/session`, {
    method: "PATCH",
    body: JSON.stringify({ driving }),
  });

export const createBotRoutine = (botId: string, input: BotRoutineInput) =>
  call<BotRoutine>(`/api/bots/${botId}/routines`, { method: "POST", body: JSON.stringify(input) });

export const updateBotRoutine = (botId: string, id: string, input: Partial<BotRoutineInput>) =>
  call<BotRoutine>(`/api/bots/${botId}/routines/${id}`, { method: "PATCH", body: JSON.stringify(input) });

export const deleteBotRoutine = (botId: string, id: string) =>
  call<{ ok: true }>(`/api/bots/${botId}/routines/${id}`, { method: "DELETE" });

export const runBotRoutine = (botId: string, id: string) =>
  call<BotRun>(`/api/bots/${botId}/routines/${id}/run`, { method: "POST" });

/** A skill in the bot's library (spec 38), and whether it has it loaded. */
export type BotSkill = {
  id: string;
  name: string;
  description: string | null;
  source: string;
  loaded: boolean;
};

export const getBotSkills = (botId: string) => call<{ skills: BotSkill[] }>(`/api/bots/${botId}/skills`);

export const setBotSkills = (botId: string, skillIds: string[]) =>
  call<{ skills: BotSkill[] }>(`/api/bots/${botId}/skills`, { method: "PUT", body: JSON.stringify({ skillIds }) });

/** Install a skills.sh skill into the library and load it on the bot. */
export const installBotSkill = (botId: string, registryId: string) =>
  call<{ skills: BotSkill[] }>(`/api/bots/${botId}/skills`, { method: "POST", body: JSON.stringify({ registryId }) });

/** A bot's phone calls (D-123): whether calls are set up for it, and its own rules. */
export type BotCallRules = {
  auto: "default" | "custom" | "off";
  onFinished?: boolean;
  onNeedsInput?: boolean;
  onFailed?: boolean;
  minMinutes?: number;
};
export type BotCallSettings = {
  connected: boolean;
  allowed: boolean;
  rules: BotCallRules;
  general: { onFinished: boolean; onNeedsInput: boolean; onFailed: boolean; minMinutes: number };
};
export const getBotCallSettings = (id: string) => call<BotCallSettings>(`/api/bots/${id}/call-rules`);
export const saveBotCallRules = (id: string, rules: BotCallRules) =>
  call<BotCallSettings>(`/api/bots/${id}/call-rules`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(rules),
  });
