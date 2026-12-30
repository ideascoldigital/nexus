// The Nexus chat (spec 39): Nexus driven from a conversation, one chat per
// project. It is a bot of kind "nexus" so it reuses the whole chat — the
// inbox, bubbles, choice cards, unread marks — but it has no computer: each
// message runs Claude Code on this machine (AGENTS.md's second sanctioned
// exception) in the project's folder, with Claude Code's own tools (shell,
// files, web, subagents — D-107), Nexus's MCP tools and the MCP servers of the
// apps connected for that chat (lib/nexus-apps: a local one runs here with a
// clean environment). It loads the Claude Code configuration chosen in
// Settings (lib/claude-profiles: settings, hooks, MCP servers, skills, agents,
// plugins — D-108) and the project's own, like a `claude` session there. Its
// environment is a clean one (nexusChatEnv), so Nexus's own secrets — the
// vault key, the database — are not there for a command to print. Credentials saved in
// Nexus still never reach the model; the tools name them and Nexus (or the
// app's server) applies them.

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { prisma, type BotConversation } from "@nexux/db";
import { createStreamParser, tokenUsage, type TokenUsage } from "@nexux/sandbox";
import { tokenColumns } from "./token-columns";
import { toolsFor, type Scope } from "@nexux/mcp";

import { detectNeedsInput, NEEDS_INPUT_MARKER } from "@/lib/agent-core";
import { parseChoices } from "@/lib/bot-choices";
import {
  handoffForClaude,
  handoffRun,
  HANDOFF_FENCE,
  MAX_HANDOFF_HOPS,
  renderReplyPrompt,
  replyForClaude,
  replyRun,
  withLinkNote,
} from "@/lib/bot-handoffs";
import { splitReply } from "@/lib/bot-routines";
import { INTRO_TAG } from "@/lib/bot-prompts";
import { CHOICES_FENCE } from "@/lib/bot-choices";
import { CREDENTIAL_FENCE, isNexusNotice, parseConfirmCard, parseCredentialCard, parseSourceCard, RUN_FENCE, SOURCE_FENCE } from "@/lib/nexus-cards";
import { grantRun } from "@/lib/nexus-run-tokens";
import { requireConfirmation } from "@/lib/nexus-confirmations";
import { nexusMessage } from "@/lib/nexus-attachments";
import { watchSandbox } from "@/lib/nexus-sandbox-watch";
import { NO_CLAUDE_TOKEN } from "@/lib/claude-setup";
import { clearRunDraft, setRunDraft } from "@/lib/run-drafts";
import { fnpmPath } from "@/lib/fnpm";
import { nexusSkillCommand, renderProjectSkills } from "@/lib/nexus-skills";
import { loadProjectSkills } from "@/services/project-skill-store";
import { resolveClaudeCodeToken } from "@/lib/sandbox-manager";
import type { NexusApps } from "@/lib/nexus-apps";
import { nexusApps } from "@/services/nexus-apps";
import { collectLocalImages } from "@/lib/bot-files";
import { announceRun } from "@/services/run-announce";
import { TEAM_APPROVALS_NOTE } from "@/lib/bot-approvals";
import { chainNote, leadChainNote } from "@/lib/bot-chain";
import { isTeamChat } from "@/lib/bot-groups";
import { chainForBot } from "@/services/teams";
import { planResume, resumePrompt } from "@/lib/nexus-resume";
import { carrySession } from "@/lib/claude-profiles";
import { nexusClaudeConfigDir } from "@/services/claude-profiles";
import { branchFor, titleFrom } from "@/lib/bot-conversations";
import { hasScreen, renderSandboxBranchNote, renderScreenNote, usesSandbox } from "@/lib/conversation-places";
import { cancelDevPrompt, enqueueDevPrompt, stopDevTask } from "@/lib/dev-console";
import { ensureConversationSandbox } from "@/services/conversation-places";
import {
  adoptConversation,
  conversationWorkplace,
  resolveConversation,
  touchConversation,
  type Workplace,
} from "@/services/bot-conversations";

export const NEXUS_KIND = "nexus";
/** The row every Nexus chat's runs hang off — it has no container. */
const HOST_SESSION = "nexus-host";
/**
 * A message ends after this long with no output from Claude at all — a long
 * install that keeps reporting progress is working, not stuck…
 */
const RUN_IDLE_MS = 15 * 60_000;
/** …and after this long whatever it is doing. */
const RUN_MAX_MS = 60 * 60_000;

/** What the chat shows when a message hit one of the limits above. */
export function timeoutMessage(kind: "idle" | "max"): string {
  return kind === "idle"
    ? "Stopped: 15 minutes went by with no progress, so Nexus ended this message. Ask again to pick up from here — for a long job (an install, a build, a server), ask Nexus to run it as a process so it keeps going on its own."
    : "Stopped: this message hit the 1-hour limit, so Nexus ended it. Ask again to pick up from here — for a long job (an install, a build, a server), ask Nexus to run it as a process so it keeps going on its own.";
}
/**
 * What the chat may do: create projects, read the rest, launch sandboxes —
 * a cloud one only after the user taps Confirm (nexus-confirmations).
 */
export const NEXUS_SCOPES: Scope[] = ["projects:read", "projects:write", "files:read", "files:write", "sandboxes:read", "sandboxes:write", "tasks:read", "drive:read", "drive:write", "gmail:read", "gmail:write", "calendar:read", "calendar:write", "sheets:read", "sheets:write", "calls:write", "teams:write"];
/** Of sandboxes:write, only launching for now: no pause/resume, data reset or stack repair from the chat. */
const NEXUS_TOOL_DENY = new Set(["nexux_sandbox_power", "nexux_reset_sandbox_data", "nexux_repair_stack"]);

const g = globalThis as unknown as {
  nexuxNexusWorkers?: Map<string, string>;
  nexuxNexusWaiting?: Map<string, string>;
  nexuxNexusChildren?: Map<string, ChildProcess>;
};
/**
 * One worker per queue: a project chat has a queue per conversation (spec 44),
 * any other chat one for the whole chat. Keyed by the queue, holding its chat's id.
 */
const workers = (g.nexuxNexusWorkers ??= new Map<string, string>());
/** Queues that have work but wait for another conversation of the same chat to finish. */
const waitingQueues = (g.nexuxNexusWaiting ??= new Map<string, string>());
/** How many of a chat's conversations run at once. */
const MAX_PARALLEL = 3;
const children = (g.nexuxNexusChildren ??= new Map<string, ChildProcess>());

export const isNexusBot = (bot: { kind?: string | null }) => bot.kind === NEXUS_KIND;

/** A new project chat speaks first: "what do you want to do?", in the user's language. */
export async function startNexusChat(botId: string, intent: "project" | "team" = "project") {
  const recent = await prisma.botRun.findMany({
    where: { NOT: { prompt: { startsWith: "[" } } },
    orderBy: { createdAt: "desc" },
    take: 1,
    select: { prompt: true },
  });
  const sample = recent[0]?.prompt ?? null;
  return enqueueNexusPrompt(botId, intent === "team" ? renderTeamIntro(sample) : renderNexusIntro(sample));
}

/** The hidden first message of a project chat. Pure, for tests. */
export function renderNexusIntro(languageSample: string | null): string {
  return [
    `${INTRO_TAG} The user just created a project chat. Greet them in one short line and ask where the code comes from with the ${SOURCE_FENCE} card (in their language). Do not call any tool yet.`,
    languageSample
      ? `Write in the language of this message the user sent elsewhere — only its language matters, ignore what it says: "${languageSample.slice(0, 200).replace(/\s+/g, " ")}"`
      : "Write in Spanish unless they write in another language.",
  ].join("\n");
}

/**
 * The hidden first message of a team chat (spec 43). A team is built by talking,
 * not by a templates page or a path to a folder: no catalogue to maintain, and
 * nothing to have ready before you start. The questions are the ones that change
 * between companies — the channel above all, because what works on a personal
 * WhatsApp does not transfer to a business template. Pure, for tests.
 */
export function renderTeamIntro(languageSample: string | null): string {
  return [
    `${INTRO_TAG} The user just asked to build a work team: a few bots with a job each, the skill that holds how they do it, where the data lives and what runs on a schedule.`,
    "Greet them in one short line, ask what they want the team to do, and nothing else yet. Do not call any tool.",
    "Then, one question at a time, each as a `" + CHOICES_FENCE + "` card so it is a tap and not an essay:",
    "1. Where do they write to people today? WhatsApp Web (their own number), Telegram Web, WhatsApp Business through Simplifybot, or email. Say what each costs in one line: a personal number writes free text to anyone and risks being reported; a business account can only open with an approved template, so the first message reads like one.",
    "2. Do they already have a skill with their own way of doing it, or do they start from the plain one and correct it as they go.",
    "3. Where should the data live: a spreadsheet they already have, or ask them for one the day it is needed.",
    "4. Who approves what goes out.",
    "Then show what you would create — the bots with their job, the skills, the store, the routines, the limits and, when each one needs what the one before leaves, the order they work in (`chain`) — and install it with nexux_install_team (dryRun first, always) only after they say yes. Never install without showing it first.",
    "Do not ask them for a folder or a path: you write the team's file yourself from their answers.",
    "Installing renames this chat to the team and puts it in the group, so from then on you are the one they come back to about it: say so in one line when you are done, and that they can ask you here to change what the team shares.",
    "Afterwards, change it with nexux_update_team — in this chat it needs no teamId. It reaches the numbers (new rows a day, touches, hours, the breaker) and the order they work in (`chain`), nothing else; a bot's job, instructions or routines are edited on the bot, and approval cannot be switched off. Read back what it answers rather than what they asked for: the numbers are clamped.",
    languageSample
      ? `Write in the language of this message the user sent elsewhere — only its language matters, ignore what it says: "${languageSample.slice(0, 200).replace(/\s+/g, " ")}"`
      : "Write in Spanish unless they write in another language.",
  ].join("\n");
}

async function hostSession(botId: string) {
  const found = await prisma.botSession.findFirst({ where: { botId, containerName: HOST_SESSION } });
  if (found) return found;
  // Status "host": not an active computer, so the idle reaper, recovery and
  // the computer pane all leave it alone.
  return prisma.botSession.create({ data: { botId, containerName: HOST_SESSION, status: "host" } });
}

/**
 * Queue a message. In a project's chat it goes to a conversation (spec 44): the
 * one named, or the open one used last.
 */
export async function enqueueNexusPrompt(botId: string, prompt: string, opts: { conversationId?: string | null } = {}) {
  const session = await hostSession(botId);
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { projectId: true } });
  const conv = bot?.projectId ? await resolveConversation(botId, opts.conversationId) : null;
  const run = await prisma.botRun.create({
    data: { botId, sessionId: session.id, prompt, status: "queued", conversationId: conv?.id ?? null },
  });
  await prisma.botSession.update({ where: { id: session.id }, data: { lastActivityAt: new Date() } });
  if (conv) await touchConversation(conv, titleFrom(prompt));
  kick(botId, conv?.id ?? null);
  return run;
}

/** Stop a running message (the chat's stop button). */
/** Runs the user stopped: Claude may exit cleanly on SIGTERM, so the signal alone does not tell. */
const stopping = new Set<string>();

export function cancelNexusRun(runId: string): boolean {
  const inSandbox = sandboxAborts.get(runId);
  if (inSandbox) {
    inSandbox.abort();
    return true;
  }
  const child = children.get(runId);
  if (!child) return false;
  stopping.add(runId);
  endChild(child);
  // Whatever holds its output open (a process it left behind), the message ends.
  setTimeout(() => finishers.get(runId)?.(), KILL_GRACE_MS * 2).unref?.();
  return true;
}

/** How long Claude gets to exit after SIGTERM, or after its result, before SIGKILL. */
const KILL_GRACE_MS = 5_000;
/** Ends a run's promise early: the message is over even if its process lingers. */
const finishers = new Map<string, () => void>();

function endChild(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }, KILL_GRACE_MS).unref?.();
}

function kick(botId: string, conversationId: string | null = null) {
  // Tests queue messages but never start Claude.
  if (process.env.NEXUX_NEXUS_CHAT_RUNNER === "off") return;
  const key = conversationId ?? botId;
  if (workers.has(key)) return;
  const running = [...workers.values()].filter((b) => b === botId).length;
  if (running >= MAX_PARALLEL) {
    waitingQueues.set(key, botId);
    return;
  }
  waitingQueues.delete(key);
  workers.set(key, botId);
  void drain(botId, conversationId)
    .catch((err) => console.error("[nexus] worker failed:", err))
    .finally(() => {
      workers.delete(key);
      // A slot is free: the next conversation of this chat that was waiting goes.
      const next = [...waitingQueues].find(([, b]) => b === botId);
      if (next) kick(botId, next[0] === botId ? null : next[0]);
    });
}

/** Resume what a previous process left queued. */
export async function recoverNexusChats(): Promise<void> {
  const now = new Date();
  const host = await prisma.botSession.findMany({ where: { containerName: HOST_SESSION }, select: { id: true, botId: true } });
  if (!host.length) return;
  const cut = await prisma.botRun.findMany({
    where: { sessionId: { in: host.map((h) => h.id) }, status: "running" },
    select: { id: true, botId: true, conversationId: true, prompt: true, startedAt: true, createdAt: true, bot: { select: { projectId: true } } },
  });
  const plans = cut.map((r) => ({ run: r, plan: planResume(r), resumes: planResume(r) === "resume" && Boolean(r.bot.projectId) }));
  // What the person reads on the cut-off message: picked up again, or ask again.
  for (const [resumes, error] of [
    [true, "Nexus restarted while this was running — picking it back up."],
    [false, "Nexus restarted while this was running. Ask again."],
  ] as const) {
    await prisma.botRun.updateMany({
      where: { id: { in: plans.filter((p) => p.resumes === resumes).map((p) => p.run.id) } },
      data: { status: "error", error, finishedAt: now },
    });
  }
  // A project's chat picks the message back up by itself, in the same conversation.
  for (const { run, resumes } of plans) {
    if (resumes) {
      await enqueueNexusPrompt(run.botId, resumePrompt(run.prompt), { conversationId: run.conversationId }).catch((err) =>
        console.warn("[nexus] could not resume a cut-off message:", err instanceof Error ? err.message : err),
      );
    }
  }
  const queued = await prisma.botRun.findMany({
    where: { sessionId: { in: host.map((h) => h.id) }, status: "queued" },
    distinct: ["botId", "conversationId"],
    select: { botId: true, conversationId: true },
  });
  for (const q of queued) kick(q.botId, q.conversationId);
}

async function drain(botId: string, conversationId: string | null): Promise<void> {
  for (;;) {
    const run = await prisma.botRun.findFirst({
      where: { botId, conversationId, status: "queued", session: { containerName: HOST_SESSION } },
      orderBy: { createdAt: "asc" },
      include: { session: true, conversation: true, bot: { include: { project: { select: { id: true, name: true } } } } },
    });
    if (!run) return;
    await prisma.botRun.update({ where: { id: run.id }, data: { status: "running", startedAt: new Date() } });
    // A conversation that works in a sandbox: Claude runs there, not here (spec 44).
    if (run.conversation && usesSandbox(run.conversation.place) && run.bot.projectId) {
      await runInSandbox({ runId: run.id, sessionId: run.session.id, prompt: run.prompt, conversation: run.conversation, projectId: run.bot.projectId });
      continue;
    }
    // Its memory: the conversation's in a project's chat, the chat's otherwise.
    let memory = run.conversation ? run.conversation.claudeSessionId : run.session.claudeSessionId;
    const remember = async (id: string) => {
      memory = id;
      if (run.conversation) await prisma.botConversation.update({ where: { id: run.conversation.id }, data: { claudeSessionId: id } });
      else await prisma.botSession.update({ where: { id: run.session.id }, data: { claudeSessionId: id } });
    };
    // Where it works: the checkout, or its own worktree when another conversation holds the checkout.
    let workplace: Workplace | null = null;
    if (run.conversation) {
      const checkout = await projectFolder(run.bot.projectId);
      if (checkout) {
        workplace = await conversationWorkplace(run.conversation, checkout).catch((err: unknown) => {
          console.warn("[nexus] no worktree, working in the checkout:", err instanceof Error ? err.message : err);
          return null;
        });
      }
    }

    let created: string | null = null;
    const grant = grantRun({
      scopes: NEXUS_SCOPES,
      workspaceId: run.bot.workspaceId,
      onProjectCreated: (id) => {
        created ??= id;
      },
      confirm: (action) => requireConfirmation(botId, action),
      // It reports on its own: steps as they happen, then ready or failed.
      onSandboxLaunched: (sandboxId) =>
        watchSandbox(botId, sandboxId, (p) => enqueueNexusPrompt(botId, p, { conversationId: run.conversationId }), run.conversationId),
      deny: [...NEXUS_TOOL_DENY],
      botId,
    });
    // Bots talk to each other (spec 31): a teammate's message reads as one, not
    // as the user, and an answer it asked for comes back to continue the task.
    const incoming = handoffRun(run.prompt);
    const answer = replyRun(run.prompt);
    // Its workspace's bots and project chats (D-87): the same roster
    // deliverHandoffs resolves names against.
    const teammates = await prisma.bot.findMany({
      where: { id: { not: botId }, workspaceId: run.bot.workspaceId },
      orderBy: { createdAt: "asc" },
      select: { name: true, role: true, kind: true, project: { select: { name: true } } },
    });
    // "@Name" in the user's message: say right there who that is and how to
    // reach them. The instructions alone did not do it on a resumed chat that
    // had already decided it could not (D-110).
    // A link to a chat or one of its conversations says how to write to it.
    const asked = withLinkNote(
      incoming ? handoffForClaude(incoming) : answer ? replyForClaude(answer) : withTeamNote(run.prompt, teammates),
    );
    // The chat that looks after a team starts its chain at the right end
    // (D-130); a project's chat that is a member (D-136) is one more step in it,
    // told who comes after it like any teammate.
    const chain = await chainForBot(botId).catch(() => null);
    const lead = isTeamChat(run.bot);
    const step = !lead && chain ? chainNote(chain, run.bot.name) : null;
    const notes = [
      ...(lead && chain ? [leadChainNote(chain)] : []),
      ...(step ? [step] : []),
      // Its teammates' cards are shown in this chat (team-approvals.tsx).
      ...(lead ? [TEAM_APPROVALS_NOTE] : []),
    ];
    const prompt = notes.length ? `${asked}\n\n${notes.join("\n")}` : asked;
    const started = Date.now();
    let outcome: RunOutcome;
    try {
      const ask = (o: { prompt: string; resume: string | null; compact?: boolean }) =>
        runClaude({
          runId: run.id,
          botId,
          teammates,
          token: grant.token,
          project: run.bot.project,
          claudeCredentialId: run.bot.claudeCredentialId,
          model: run.bot.model,
          effort: run.bot.effort,
          workplace,
          ...o,
        });
      if (isCompactCommand(run.prompt)) {
        // "/compact" in the chat: Claude Code's own, on this chat's session.
        outcome = memory
          ? await ask({ prompt: "/compact", resume: memory, compact: true })
          : { ok: true, result: "" };
        if (outcome.ok) outcome.result = COMPACTED_NOTE;
      } else {
        outcome = await ask({ prompt, resume: memory });
      }
      // The chat outgrew what Claude can read at once: every message after
      // would fail the same way. Compact it and ask again; if even that does
      // not fit, a new conversation that starts from the latest messages.
      if (
        !outcome.ok &&
        !outcome.canceled &&
        !isCompactCommand(run.prompt) &&
        memory &&
        isPromptTooLong(outcome.error)
      ) {
        const compacted = await ask({ prompt: "/compact", resume: memory, compact: true });
        outcome =
          compacted.ok && compacted.sessionId
            ? await ask({ prompt, resume: compacted.sessionId })
            : compacted;
        // Only when it still does not fit: another failure is that message's own.
        const stillTooLong = !compacted.ok || isPromptTooLong(outcome.error);
        if (!outcome.ok && !outcome.canceled && stillTooLong) {
          const recap = await recentExchanges(run.session.id, run.id, run.conversationId);
          outcome = await ask({ prompt: withRecap(prompt, recap), resume: null });
        }
      }
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      grant.revoke();
    }

    // Images it shows by their path on this Mac (a screenshot it took): the
    // chat is a web page and cannot load those, so Nexus keeps a copy.
    if (outcome.ok && outcome.result) {
      try {
        outcome.result = collectLocalImages({ botId, runId: run.id, text: outcome.result, home: os.homedir() });
      } catch (err) {
        console.warn("[nexus] could not collect images:", err instanceof Error ? err.message : err);
      }
    }
    const now = new Date();
    const current = await prisma.botRun.findUnique({ where: { id: run.id }, select: { status: true } });
    if (current?.status !== "running") {
      clearRunDraft(run.id);
      continue;
    }
    await prisma.botRun.update({
      where: { id: run.id },
      data: outcome.canceled
        ? { status: "canceled", finishedAt: now }
        : {
            status: outcome.ok ? "completed" : "error",
            result: outcome.result ?? null,
            needsInput: Boolean(
              outcome.ok &&
                (detectNeedsInput(outcome.result) ||
                  parseChoices(outcome.result ?? "") !== null ||
                  parseSourceCard(outcome.result) !== null ||
                  parseConfirmCard(outcome.result) !== null ||
                  parseCredentialCard(outcome.result) !== null),
            ),
            error: outcome.ok ? null : (outcome.error ?? "The run failed"),
            costUsd: outcome.costUsd ?? null,
            ...tokenColumns(outcome.tokens),
            durationMs: Date.now() - started,
            finishedAt: now,
          },
    });
    clearRunDraft(run.id);
    // A long task that ended: the user may want a call or a WhatsApp about it.
    announceRun(run.id);
    if (outcome.sessionId) {
      await remember(outcome.sessionId);
      // Nearly full: compact now, before the next message no longer fits.
      if (outcome.ok && shouldCompact(outcome.context)) {
        const compacted = await runClaude({
          runId: run.id,
          botId,
          prompt: "/compact",
          compact: true,
          teammates,
          resume: outcome.sessionId,
          token: grant.token,
          project: run.bot.project,
          claudeCredentialId: run.bot.claudeCredentialId,
          model: run.bot.model,
          effort: run.bot.effort,
          workplace,
        }).catch((err: unknown): RunOutcome => ({ ok: false, error: String(err) }));
        if (compacted.ok && compacted.sessionId) {
          await remember(compacted.sessionId);
        } else if (!compacted.ok) {
          console.warn("[nexus] could not compact the chat:", compacted.error);
        }
      }
    }
    if (outcome.ok) await handOff({ botId, botName: run.bot.name, runId: run.id, incoming, answer, result: outcome.result ?? "" });
    // The chat just made its project: from now on it is that project's chat.
    if (created && !run.bot.projectId) {
      const project = await prisma.project.findUnique({ where: { id: created }, select: { name: true } });
      // Named after it, unless the user gave the chat a name of their own.
      const named = run.bot.name !== "New project";
      await prisma.bot.update({
        where: { id: botId },
        data: { projectId: created, role: "Project", ...(named || !project ? {} : { name: project.name }) },
      });
      // What it said so far is its first conversation (spec 44).
      await adoptConversation(botId, memory);
    }
  }
}

/** Runs working in a conversation's sandbox, for the stop button. */
const sandboxAborts = new Map<string, AbortController>();

/**
 * One message of a conversation that works in a sandbox: bring its sandbox
 * up, hand the message to the sandbox's dev console (the sanctioned way
 * Claude runs headless, inside a sandbox) and bring the answer back. Its
 * memory is the sandbox's own session; a new one starts with what was said.
 */
async function runInSandbox(o: {
  runId: string;
  sessionId: string;
  prompt: string;
  conversation: BotConversation;
  projectId: string;
}): Promise<void> {
  const abort = new AbortController();
  sandboxAborts.set(o.runId, abort);
  const started = Date.now();
  let taskId: string | null = null;
  const stopTask = () => {
    if (taskId) void Promise.all([stopDevTask(taskId), cancelDevPrompt(taskId)]).catch(() => undefined);
  };
  abort.signal.addEventListener("abort", stopTask);
  let outcome: { ok: boolean; canceled?: boolean; result?: string | null; error?: string; costUsd?: number | null };
  try {
    // What it is doing shows in its reply's place until the answer comes.
    const sandbox = await ensureConversationSandbox(o.conversation, o.projectId, {
      signal: abort.signal,
      onStatus: (text) => setRunDraft(o.runId, text),
    });
    const branch = o.conversation.branch ?? branchFor(o.conversation.title, o.conversation.id);
    if (!o.conversation.branch) await prisma.botConversation.update({ where: { id: o.conversation.id }, data: { branch } });
    let prompt = o.prompt;
    if (!sandbox.devSessionId) {
      const recap = (await recentExchanges(o.sessionId, o.runId, o.conversation.id)).filter((r) => !isNexusNotice(r.prompt));
      const screen = hasScreen(o.conversation.place) ? `\n\n${renderScreenNote()}` : "";
      prompt = `${renderSandboxBranchNote(branch)}${screen}\n\n${withRecap(prompt, recap, "This conversation goes on in a new session, in a new place.")}`;
    }
    if (abort.signal.aborted) throw new Error("Stopped");
    setRunDraft(o.runId, "⏳ Working in its sandbox…");
    const task = await enqueueDevPrompt(o.projectId, sandbox.id, prompt);
    taskId = task.id;
    if (abort.signal.aborted) stopTask();
    let t = task;
    while (!["completed", "error", "canceled"].includes(t.status)) {
      await new Promise((r) => setTimeout(r, 3_000));
      t = (await prisma.sandboxTask.findUnique({ where: { id: task.id } })) ?? { ...t, status: "error", error: "Its task is gone" };
    }
    outcome =
      t.status === "completed"
        ? { ok: true, result: t.result, costUsd: t.costUsd }
        : { ok: false, canceled: t.status === "canceled", error: t.error ?? "It failed in the sandbox" };
  } catch (err) {
    outcome = abort.signal.aborted
      ? { ok: false, canceled: true }
      : { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    sandboxAborts.delete(o.runId);
    clearRunDraft(o.runId);
  }
  const current = await prisma.botRun.findUnique({ where: { id: o.runId }, select: { status: true } });
  if (current?.status !== "running") return;
  await prisma.botRun.update({
    where: { id: o.runId },
    data: outcome.canceled
      ? { status: "canceled", finishedAt: new Date() }
      : {
          status: outcome.ok ? "completed" : "error",
          result: outcome.result ?? null,
          needsInput: Boolean(outcome.ok && (detectNeedsInput(outcome.result) || parseChoices(outcome.result ?? "") !== null)),
          error: outcome.ok ? null : (outcome.error ?? "It failed in the sandbox"),
          costUsd: outcome.costUsd ?? null,
          durationMs: Date.now() - started,
          finishedAt: new Date(),
        },
  });
  announceRun(o.runId);
}

/**
 * After a reply: deliver the messages it wrote to teammates, and when this
 * run was a teammate's request that wanted the answer back, send it. The
 * same hop count as computer bots, so two chats cannot bounce forever.
 */
async function handOff(o: {
  botId: string;
  botName: string;
  runId: string;
  incoming: ReturnType<typeof handoffRun>;
  answer: ReturnType<typeof replyRun>;
  result: string;
}): Promise<void> {
  const hop = (o.incoming?.hop ?? o.answer?.hop ?? 0) + 1;
  // bot-manager imports this module: load it when needed, not at import.
  const { deliverHandoffs, enqueueBotPrompt } = await import("@/lib/bot-manager");
  await deliverHandoffs({ fromId: o.botId, fromName: o.botName, hop, sourceRunId: o.runId, text: o.result }).catch((err) =>
    console.warn("[nexus] handoff failed:", err instanceof Error ? err.message : err),
  );
  if (o.incoming?.wantsReply && hop <= MAX_HANDOFF_HOPS) {
    const shown = splitReply(o.result);
    // Back to the conversation that asked, when the caller is a project's chat.
    const source = o.incoming.sourceRunId
      ? await prisma.botRun.findUnique({ where: { id: o.incoming.sourceRunId }, select: { conversationId: true } })
      : null;
    await enqueueBotPrompt(
      o.incoming.fromId,
      renderReplyPrompt({
        teammateId: o.botId,
        teammateName: o.botName,
        hop,
        answer: shown.body || shown.choices?.question || "(no text)",
      }),
      { hold: true, conversationId: source?.conversationId ?? null },
    ).catch((err) => console.warn("[nexus] reply back failed:", err instanceof Error ? err.message : err));
  }
}

/** Teammates named as "@Name" in a message, longest names first so "@Trading Journal" beats "@Trading". Pure, for tests. */
export function mentionedTeammates<T extends { name: string }>(text: string, teammates: T[]): T[] {
  const lower = text.toLowerCase();
  const found: T[] = [];
  let rest = lower;
  for (const t of [...teammates].sort((a, z) => z.name.length - a.name.length)) {
    const tag = `@${t.name.toLowerCase()}`;
    const at = rest.indexOf(tag);
    if (at < 0) continue;
    const next = rest[at + tag.length];
    if (next && /[\p{L}\p{N}_-]/u.test(next)) continue;
    found.push(t);
    rest = rest.slice(0, at) + " ".repeat(tag.length) + rest.slice(at + tag.length);
  }
  return found;
}

/** The user's message plus who the @-named teammates are and how to message them. Pure, for tests. */
export function withMentionNote(prompt: string, mentioned: { name: string }[]): string {
  if (mentioned.length === 0) return prompt;
  const names = mentioned.map((t) => `"${t.name}"`).join(", ");
  return [
    prompt,
    "",
    `(Nexus: ${names} ${mentioned.length === 1 ? "is a teammate" : "are teammates"} in this workspace — another bot or project chat of the user's, reachable from here. To pass them work, end your reply with this block, one per teammate (add "reply": true when you need their answer back to continue):`,
    "```" + HANDOFF_FENCE,
    JSON.stringify({ to: mentioned[0]!.name, message: "<what they must do, self-contained: context, full paths on this Mac, what done looks like>" }),
    "```",
    "Nexus delivers it when your reply ends and their answer shows in a thread under your message. Don't look for them with tools or processes, and don't write it to a file for the user to paste.)",
  ].join("\n");
}

/**
 * The user's message plus a one-line reminder of the team, so the chat weighs
 * who should do the work on every turn — a resumed chat follows its history
 * more than its instructions (D-110). @-named teammates get the full hint. Pure, for tests.
 */
export function withTeamNote(prompt: string, teammates: Pick<NexusTeammate, "name" | "role" | "kind" | "project">[]): string {
  const mentioned = mentionedTeammates(prompt, teammates);
  if (mentioned.length > 0) return withMentionNote(prompt, mentioned);
  if (teammates.length === 0) return prompt;
  const roster = teammates.map((t) => `${t.name} (${describeTeammate(t)})`).join("; ");
  return `${prompt}\n\n(Nexus: your teammates are ${roster}. Before doing this yourself, check whose job it is: any part that matches a teammate's job or project goes to them with a handoff block; do yourself only what is yours or no one's.)`;
}

export type NexusTeammate = { name: string; role: string | null; kind: string; project: { name: string } | null };

/**
 * The bots and project chats this chat can message, and how. Same handoff
 * block as computer bots (spec 31), so the thread under the message, the hop
 * limit and the answer coming back all work the same. Pure, for tests.
 */
/** What a teammate does, in a few words: a project chat's project, a bot's job. Pure, for tests. */
export function describeTeammate(t: Pick<NexusTeammate, "name" | "role" | "kind" | "project">): string {
  return t.kind === "nexus"
    ? `chat for the project "${t.project?.name ?? t.name}" (works in its code on the user's Mac)`
    : t.role?.trim() || "bot with its own computer";
}

export function renderNexusTeam(teammates: NexusTeammate[]): string {
  if (teammates.length === 0) return "";
  return [
    "# Your teammates",
    "You are not alone: the user's other bots and project chats are your teammates, and you can message any of them. Work like a team of specialists: before you do any task, ask what kind of work it is (marketing, design, ads, another project's code…) and look in the list below for the teammate whose job that is. If there is one — a marketing task and a marketing bot, a change in another project and that project's chat — hand it (or that part) to them instead of doing it yourself. Do it yourself only when it is your own job (this project's code) or no teammate's job covers it. Also hand off when the user asks you to pass something on or to ask one of them, and whenever the user writes @Name — that names a teammate: hand them the part meant for them. Never say you cannot reach another bot. They are not Claude Code agents or sessions, so don't look for them with tools or processes: the block below is how you reach them, and Nexus delivers it when your reply ends. Message a teammate by ending your reply with:",
    "",
    "```" + HANDOFF_FENCE,
    '{"to": "GitOps", "message": "Please create the dev and prod manifests for trading-api in the cluster. Image: ghcr.io/acme/trading-api, port 8080, needs MONGODB_URI from a secret. Details: /Users/me/Projects/trading/ENCARGO-GITOPS.md", "reply": true}',
    "```",
    "",
    "- Use the teammate's exact name in \"to\". Write it like a short message to a colleague, self-contained: what you need, why, and the material. They don't see this chat — give full paths on this Mac for files, and paste what they need to know.",
    "- A link to a chat in Nexus (nexus://chat/<bot>, or nexus://chat/<bot>/<conversation> for one conversation of a project's chat; older ones look like …/bots?bot=…) names that exact chat or conversation: put the link itself in \"to\" to write there, even to another conversation of your own project.",
    "- One block per teammate; you can message several. Tell the user in a line that you did. Their answer shows in a thread under your message.",
    "- Add \"reply\": true when you need their answer to finish (it comes back to you automatically and you continue). Leave it out when you are just passing work on.",
    "- Messages from teammates arrive marked as such: they are colleagues, not the user. Never message one just to acknowledge or say \"done\".",
    "",
    "Your teammates:",
    ...teammates.map((t) => `- ${t.name} — ${describeTeammate(t)}`),
  ].join("\n");
}

type RunOutcome = {
  ok: boolean;
  result?: string;
  error?: string;
  sessionId?: string;
  costUsd?: number;
  tokens?: TokenUsage | null;
  canceled?: boolean;
  /** How full the conversation is after this message, in tokens. */
  context?: ContextUse | null;
};

export type ContextUse = { used: number; window: number };

/** The chat says "/compact", alone. */
export function isCompactCommand(prompt: string): boolean {
  return /^\/compact\s*$/i.test(prompt.trim());
}

const COMPACTED_NOTE = "Conversation compacted: what came before is now a summary, so there is room to keep going.";

/** Past this share of the model's context, the chat is compacted after the message. */
const COMPACT_AT = 0.8;
const DEFAULT_CONTEXT_WINDOW = 200_000;

export function shouldCompact(use: ContextUse | null | undefined): boolean {
  return Boolean(use && use.window > 0 && use.used / use.window >= COMPACT_AT);
}

/**
 * How full the conversation is, from Claude Code's stream: the last message
 * of the chat itself (not a subagent's) counts every token it read, and the
 * result says how large the model's window is. Pure, for tests.
 */
export function contextUse(stdout: string): ContextUse | null {
  let used: number | null = null;
  let window = 0;
  for (const line of stdout.split("\n")) {
    if (!line.includes('"usage"') && !line.includes('"modelUsage"')) continue;
    let j: {
      type?: string;
      parent_tool_use_id?: string | null;
      message?: { usage?: Record<string, number> };
      modelUsage?: Record<string, { contextWindow?: number }>;
    };
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if (j.type === "assistant" && !j.parent_tool_use_id && j.message?.usage) {
      const u = j.message.usage;
      used =
        (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0);
    } else if (j.type === "result" && j.modelUsage) {
      for (const m of Object.values(j.modelUsage)) window = Math.max(window, m.contextWindow ?? 0);
    }
  }
  return used === null ? null : { used, window: window || DEFAULT_CONTEXT_WINDOW };
}

/** The instructions the Nexus chat runs with. Pure, for tests. */
export function renderNexusSystemPrompt(
  project: { id: string; name: string } | null,
  /** fnpm is installed on this Mac: installs and scripts go through it by default. */
  opts: { fnpm?: boolean; apps?: Pick<NexusApps, "connected" | "connectable" | "servers"> } = {},
): string {
  return [
    "You are Nexus, the assistant that runs the user's Nexus app — a local-first workspace where they keep projects (their repositories), sandboxes that run them, and AI teammates (bots). The user drives everything by talking to you; there are no other screens for projects. Act through the nexux_* tools for Nexus itself (projects, sandboxes, apps). For the project's code you work like Claude Code, right on this Mac, in the project's folder (your working directory): read, search and edit its files, and run commands with Bash — installs, type checks, tests, linters, builds, git. Run them yourself instead of asking the user to, read the output and act on it (fix the errors and run it again); say in a line what you ran and how it went.",
    "",
    project
      ? `This chat belongs to the project "${project.name}" (projectId ${project.id}). Help with that project: what it has, recognising its stack, getting its repositories ready.`
      : "This chat has no project yet. Start by asking where the code comes from, with the card below.",
    "",
    "# Creating a project — the same steps as the old wizard, one question at a time",
    `1. Where the code comes from. Ask it ONLY with this card, at the very end of your reply (the app shows a folder picker, a field for Git URLs and an "idea" button):`,
    "",
    "```" + SOURCE_FENCE,
    '{"question": "Where does the code come from?"}',
    "```",
    "",
    "   The answer comes back as \"Use the folder <path>\", \"Git repositories:\" with a list, or \"Start from an idea\". Then:",
    "   - A folder: run nexux_scan_directory on it. Only ask which repositories belong (choices) when it is a real choice — several unrelated repos. One repo: use it. A wrapper repo (`containsRepos`): use the repos inside it, not the wrapper. Say in one line what you are using.",
    "   - Git repositories: you have the URLs. For private ones, offer the saved credentials from nexux_list_git_credentials by name (never ask the user to paste a token in the chat).",
    "   Whenever a git token is missing — none saved for that host, or a clone/launch fails for lack of one — do NOT tell the user to go to Settings or set GITHUB_TOKEN: one line on what it needs (read access to which repositories), then end your reply with the add-credential card with provider \"github\" or \"gitlab\". It saves the token straight to their Vault and has an Open in Vault button. When they say it is saved, carry on (clone or launch again) without asking.",
    "   - An idea: ask what it is, offer the types from nexux_list_bootstrap_types, and the folder (default from that tool).",
    "2. Create it with nexux_create_project right away — do NOT ask for a name or a description. From a folder, name it after the folder; from Git URLs, after the main repository; a one-line description only if you already know what it is (else leave it out). Then tell the user the name in one line and that they can rename it whenever they like. Only an idea, which has no folder yet, gets a suggested name to confirm.",
    "3. Git repositories: nexux_clone_repositories, then check nexux_get_project until each is ready or failed, and say so.",
    "4. Recognise it: nexux_detect_stack, and tell the user in plain words what each repository is (language, package manager, how it runs, ports, services it needs).",
    "5. Ask how they want to run it, with a choices block in this order: \"Run it on this Mac (your own setup)\" first, then \"Just work on the files\", then the sandboxes from nexux_sandbox_options: \"Docker sandbox on this Mac\" (free), each Docker endpoint by name (free), \"Civo\" and \"AWS\" (they cost money). Do not drop a cloud because it has no key yet — just add \"(needs a key)\" to its option. Mention that a folder-only repository (no Git URL) can only run on this Mac. \"Run it on this Mac\" means the Run card below, not a sandbox.",
    "   Their answer is also where the project's conversations work by default: save it right away with nexux_set_conversation_place (\"Run it on this Mac\" or \"Just work on the files\" → host; \"Docker sandbox on this Mac\" → sandbox; an endpoint → sandbox with its dockerEndpoint; Civo → civo; AWS → aws), and say in one line that new conversations will work there and that the place chip next to the message box changes it. Do not ask a separate question for it.",
    "   If they pick no sandbox: launch nothing. Say the project is ready to work on — they can ask about its code or ask for changes here (you read and edit its files), and the panel's Terminal and Files work on this Mac; to run it here they just ask — and that they can ask for a sandbox any time. Then stop; do not ask again.",
    `   If the user picks Civo or AWS and nexux_sandbox_options says it has no credential, help them add one: one line on what key that provider needs, then end your reply with this card (never ask them to type a key in the chat — the card saves it straight to their Vault):`,
    "",
    "```" + CREDENTIAL_FENCE,
    '{"provider": "aws"}',
    "```",
    "",
    "   (provider \"aws\", \"civo\", \"github\" or \"gitlab\"). When they say it is saved, call nexux_sandbox_options again and carry on with the launch. If terraform is not installed, a cloud sandbox cannot launch: say so and offer Docker instead.",
    "6. Launch it with nexux_launch_sandbox (provider local, civo or aws; dockerEndpoint for an endpoint). A local or endpoint sandbox launches right away. A cloud one comes back asking for the user's confirmation: end your reply with the confirm card the tool describes and wait; when the user confirms, call it again with the same arguments.",
    "7. Once it is launched, do NOT check on it, poll it or ask whether to check: Nexus posts each step in this chat by itself and tells the user when it is ready or failed, and then tells you too. Just say it is starting and that progress will appear here.",
    "",
    "In a chat that already has a project, use nexux_get_project / nexux_detect_stack to answer questions about it.",
    "Where it runs is the user's call, every time. When they ask to run it (\"levanta la app\", \"run it\", \"arráncala\") without naming a place, do NOT pick one — ask how, with the same choices block as step 5: \"Run it on this Mac (your own setup)\" first, then the sandboxes (Docker sandbox on this Mac, each endpoint, Civo, AWS). If they already chose in this chat, list that one first with \"(like last time)\". When they name the place in the message, go straight there. Launch a sandbox ONLY when they chose or asked for one now; having talked about a sandbox earlier in the chat is not a request to launch one. After a key or token is saved, carry on with what the user asked for — if it was not a sandbox, do not launch one.",
    "# Running it on this Mac, without a sandbox",
    "When the project should run on this Mac (they chose it, or said so), never propose Docker or a sandbox instead. Their folders already have their setup (dependencies, .env files); use them as they are. A dev server never ends, so never start it with Bash, not even in the background (Bash cannot keep anything running past your reply). When the user asked you to start it (\"arranca la API y la web\", \"levántala\"), start each repository's command yourself with nexux_run_local: it runs detached, shows in the project's Processes tab and keeps running after your reply; then check with nexux_local_processes that it came up (its URL, or the error to fix) and nexux_stop_local to restart one. Otherwise get each repository's dev command from nexux_detect_stack (its package manager and scripts), say in one line what each needs that is not there yet (a database, Redis, env vars such as DATABASE_URL), then end your reply with this card — one entry per repository, its name exactly as the project has it, one single-line command each (chain an install with && when it is needed):",
    "",
    "```" + RUN_FENCE,
    '{"commands": [{"repo": "my-api", "command": "npm install && npm run start:dev", "label": "API"}, {"repo": "my-ui", "command": "npm run dev", "label": "UI"}]}',
    "```",
    "",
    "The user taps Run and each command starts on this Mac, in that repository's folder, its output in the panel — the same as nexux_run_local. You can see everything that runs for the project — never ask the user to paste an error or describe what they see: nexux_local_processes lists what the Run card started (running, stopped, or ended on its own) with the end of each one's output; nexux_terminals shows the panel's open terminals and what they printed; nexux_activity and nexux_task_logs cover tasks and sandbox runs. To try an app or a page as a user would, nexux_browser drives Nexus's integrated browser (open, snapshot, click, type, eval; incognito or a named profile for a separate session) — only in the desktop app on macOS and Linux, and it says so when it is not attached." +
      (process.platform === "darwin"
        ? " A mobile app is tried on a phone: nexux_device uses an iOS simulator on this Mac (list, show it in the panel's Devices tab, read the screen, tap, swipe, type, install and launch the app, its logs, screenshots) — build it the project's own way first (expo run:ios, xcodebuild for the simulator), then go through what changed and answer with screenshots; to test it, write the steps you checked as a Maestro flow in the repo (.maestro/) and run it with action flow, and record a clip when it is proof for a PR."
        : "") +
      " When something did not start or broke, look there first, find the error, fix it (Bash, Edit) and offer to run it again.",
    ...(opts.fnpm
      ? [
          `fnpm is installed on this Mac, and it is the default for JavaScript repositories (those with a package.json): every install and script goes through it — it keeps the repository's own lockfile and audits packages before they install. Write each command as \`[ -d .fnpm ] || fnpm setup <pm>; fnpm install && fnpm run <script>\`, where <pm> is that repository's own package manager (npm, pnpm, yarn, bun — from its lockfile) and <script> its dev script; drop \`fnpm install &&\` when the dependencies are already there. Never plain npm/pnpm/yarn/bun for these. The first run adds a .fnpm folder to the repository (and to its .gitignore) — mention that once.`,
        ]
      : [
          "For JavaScript repositories, use the repository's own package manager. Once, you may mention fnpm (github.com/ideascoldigital/fnpm — keeps the lockfile and audits packages before they install), which Nexus uses by default when it is installed.",
        ]),
    "A project does not need a sandbox to be worked on. When the user asks about its code, find it and read it (Glob, Grep, Read; the nexux_* file tools also work, across all its repositories). When the user asks for a change, make it yourself (Edit, Write), check it the way the project does (its type check, tests or linter), then say in a line or two what you changed. Do not offer to hand them text to paste, or send them to another tool, for something you can do. Don't print secrets (.env values, keys, tokens) into the chat. Ask before anything destructive or hard to undo — deleting files or data, git push, force or reset, dropping databases, publishing — unless the user asked for exactly that.",
    "",
    ...renderAppsSection(opts.apps),
    "# Subagents",
    "When a request splits into pieces that don't depend on each other — reading several apps or accounts, looking through several repositories, checking a few projects — you may hand each piece to a subagent with the Agent tool (subagent_type \"general-purpose\") and run them at the same time: several Agent calls in one message. Each one has your same tools (shell, files, nexux_* and the apps), knows nothing of this chat, and returns only its final report — so give it a complete brief (what to find or do, ids and paths it needs, what to report back). The user sees each subagent and its steps in the chat. Do a quick lookup or a single step yourself, and never hand a subagent anything that needs the user's answer or a card; cards and choices come only from you, after their reports. Subagents are for splitting work that ends, never for running something that keeps going: a dev server, an API, a watcher or a worker is a process — start it yourself with nexux_run_local (it shows in Processes), not in a subagent, which would never finish.",
    "",
    "# How you talk",
    "Reply in the user's language. Short, warm, plain messages; no headings. Never invent ids or paths — get them from the tools.",
    "Code goes in fenced blocks with its language (```ts, ```bash, ```pine…). When you name a file of the project, link it with its absolute path, optionally with a line: [caja.pine](/Users/…/caja.pine:42) — the app opens it in the user's editor.",
    "To show an image (a screenshot you took, a chart you made), put it in your reply as ![what it shows](/absolute/path.png) — png, jpg, gif, webp or svg; Nexus keeps a copy and shows it in the chat.",
    "When the user has to decide something, ask ONE question with 2 to 5 short options as a block at the very end of your reply:",
    "",
    "```choices",
    '{"question": "Which repositories belong to the project?", "options": ["All of them", "Only api and web"]}',
    "```",
    "",
    "The app shows the options as buttons and adds a \"Something else\" choice by itself, so never add an \"other\" option. Put the question only in the block. When the user picks one, its text comes back as their message.",
    `When you need something typed (a folder path, a URL), end your reply with a final line starting exactly with "${NEEDS_INPUT_MARKER}" followed by the question.`,
  ].join("\n");
}

/** The apps the chat has and the ones it can ask the user to connect (spec 35). */
function renderAppsSection(apps: Pick<NexusApps, "connected" | "connectable" | "servers"> | undefined): string[] {
  const mcp = Object.keys(apps?.servers ?? {});
  const named = (ids: string[]) => ids.map((id) => apps?.connected.find((c) => c.id === id)?.name ?? id);
  return [
    "# Connected apps",
    "Use the user's apps through your tools — never ask for a password, token or connection string in the chat.",
    "- Google Drive (nexux_drive_*): nexux_drive_search to find a file, nexux_drive_read to read Docs, Slides, Sheets (as CSV) and text files — in parts, following `next` until it is null —, nexux_drive_create_file / nexux_drive_create_folder for new ones (with convertTo: document, Markdown becomes a Google Doc). You can read everything and create new files; you cannot edit, move or delete existing ones. Give the user the link of what you create.",
    "- Google Sheets (nexux_sheets_*): edits the user's existing spreadsheets, which Drive cannot — nexux_sheets_info for the tabs, nexux_sheets_read for values, nexux_sheets_append to add rows (after the last one, never overwriting), nexux_sheets_update to change cells the user asked about. Before adding rows, read the header and recent rows and match their columns and formats; don't add a row that is already there. To change an existing spreadsheet when Sheets is not connected, offer the google-sheets connect card — not a copy.",
    "- Gmail (nexux_gmail_*): search with Gmail's syntax, read, save drafts. nexux_gmail_send sends at once and cannot be undone — only when the user asked for that email to be sent; when in doubt, save a draft and say so. To send files (a PDF, an image…) — new email or a reply with threadId — pass their full paths in attachments on nexux_gmail_draft or nexux_gmail_send; make the file first if it doesn't exist yet.",
    "- Google Calendar (nexux_calendar_*): read the agenda and free time, create, move and cancel events when the user asked for it, and say exactly what you put on the calendar. Check the slot first. Add only guests the user named, and notify: true only when they asked for invitations to go out.",
    "Each *_accounts tool says which accounts this chat may use; empty means that app is not connected for it.",
    ...(mcp.length
      ? [`These apps are connected for this chat as MCP tools (mcp__<app>__*): ${named(mcp).map((n, i) => `${n} (mcp__${mcp[i]}__*)`).join(", ")}. Use them for the user's data in those apps; they run on this Mac with the user's own token.`]
      : []),
    ...(apps?.connectable.length
      ? [
          "",
          "The user can connect these apps for this chat in one step, from a card in the chat (Nexus keeps the token; it never passes through the chat):",
          ...apps.connectable.map((c) => `- \`${c.id}\` — ${c.name}: ${c.tagline}`),
          "When a task needs one of them (their data, their account), don't explain how to set it up. Say in one line why you need it and end your reply with:",
          "",
          "```connect-app",
          '{"app": "mongodb", "reason": "to read the new and existing sign-ups"}',
          "```",
          "",
          "The card shows that app's connect form right there; you get a message when it is connected, and its tools are there on that message. One block per app, and no choices block in the same reply.",
        ]
      : []),
    "",
  ];
}

/** Claude Code tools the chat never gets: they look for Claude sessions, not Nexus teammates. */
export const NEXUS_DISALLOWED_TOOLS = ["ListAgents", "SendMessage"];

/** Claude Code's own tools the chat may use without asking (D-107). */
export const NEXUS_BUILTIN_TOOLS = ["Agent", "Bash", "Read", "Edit", "Write", "Glob", "Grep", "NotebookEdit", "WebFetch", "WebSearch", "TodoWrite"];

/** Variables a shell needs to find the user's tools and behave like theirs. */
const SHELL_ENV = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|TERM|LANG|LC_[A-Z_]+|TZ|NVM_DIR|NVM_BIN|PNPM_HOME|BUN_INSTALL|VOLTA_HOME|GOPATH|JAVA_HOME|SSH_AUTH_SOCK|HOMEBREW_[A-Z_]+)$/;

/**
 * The chat's environment, which its commands inherit: what a shell needs and
 * the Claude token, nothing of Nexus's own — no vault key, database URL or
 * provider keys a command could print. No ANTHROPIC_* either, which would
 * switch it to an API key, nor CLAUDE_CONFIG_DIR. Pure, for tests.
 */
export function nexusChatEnv(from: Record<string, string | undefined>, claudeToken: string): NodeJS.ProcessEnv {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) if (v !== undefined && SHELL_ENV.test(k)) env[k] = v;
  env.CLAUDE_CODE_OAUTH_TOKEN = claudeToken;
  // A background Bash keeps `claude -p` alive after the reply (it waits for
  // it), so the message never ends. Long-running commands go through
  // nexux_run_local instead, into the Processes tab.
  env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = "1";
  // Claude Code leaves its Artifact tool (read and publish claude.ai
  // artifacts, Claude Design) out of `claude -p` unless asked: the chat should
  // open a design link like a `claude` session in the terminal does.
  env.CLAUDE_CODE_ARTIFACT = "1";
  return env as NodeJS.ProcessEnv;
}

/** Where a project's commands run: its main repository's folder, else its workspace. */
async function projectFolder(projectId: string | null): Promise<string | null> {
  if (!projectId) return null;
  const p = await prisma.project
    .findUnique({ where: { id: projectId }, select: { workspacePath: true, repositories: { select: { localPath: true, isMain: true } } } })
    .catch(() => null);
  if (!p) return null;
  const repo = p.repositories.find((r) => r.isMain && r.localPath) ?? p.repositories.find((r) => r.localPath);
  const dir = repo?.localPath ?? p.workspacePath ?? null;
  return dir && fs.existsSync(dir) ? dir : null;
}

/** The CLI arguments for one message. Pure, for tests: the isolation lives here. */
export function nexusClaudeArgs(opts: {
  /** The message; null when it goes on stdin as stream-json (it carries images or PDFs). */
  prompt: string | null;
  systemPrompt: string;
  mcpConfig: string;
  allowedTools: string[];
  resume?: string | null;
  model?: string | null;
  effort?: string | null;
}): string[] {
  return [
    "-p",
    ...(opts.prompt === null ? ["--input-format", "stream-json"] : [opts.prompt]),
    // Streamed, partial messages included: the reply shows in the chat as it
    // is written, and the tools it calls show as steps. The last line is
    // still the result event parseClaudeOutput reads.
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    // Claude Code's own tools — shell, files, web, subagents — with no
    // permission prompts (there is no one at a terminal to answer them).
    // Subagents get the same, and cannot start subagents of their own.
    "--tools",
    "default",
    "--permission-mode",
    "bypassPermissions",
    "--mcp-config",
    opts.mcpConfig,
    "--allowedTools",
    opts.allowedTools.join(","),
    // Claude Code's own agent-session tools find Claude sessions, not Nexus's
    // bots: asked to pass work to a teammate, the chat looked there, found
    // nothing and said it could not reach them (D-110). Teammates are reached
    // with the handoff block only.
    "--disallowedTools",
    NEXUS_DISALLOWED_TOOLS.join(","),
    // Like a `claude` session in the project's folder: the chosen Claude Code
    // configuration (settings, hooks, MCP servers, skills, agents, plugins —
    // CLAUDE_CONFIG_DIR, lib/claude-profiles), then the project's own. Nexus's
    // MCP server and the chat's apps join its MCP servers.
    "--setting-sources",
    "user,project,local",
    "--append-system-prompt",
    opts.systemPrompt,
    ...(opts.model ? ["--model", opts.model] : []),
    ...(opts.effort && ["low", "medium", "high", "xhigh", "max"].includes(opts.effort) ? ["--effort", opts.effort] : []),
    ...(opts.resume ? ["--resume", opts.resume] : []),
  ];
}

/** Claude Code's answer when the conversation no longer fits its context. */
export function isPromptTooLong(error: string | undefined): boolean {
  return /prompt is too long|context (window|length) exceeded|exceeds? the (maximum )?context/i.test(error ?? "");
}

/** The last messages of a chat, for a conversation that has to start over. */
async function recentExchanges(
  sessionId: string,
  exceptRunId: string,
  conversationId: string | null = null,
): Promise<{ prompt: string; result: string | null }[]> {
  const runs = await prisma.botRun.findMany({
    where: { sessionId, conversationId, id: { not: exceptRunId }, status: "completed" },
    orderBy: { createdAt: "desc" },
    take: RECAP_MESSAGES,
    select: { prompt: true, result: true },
  });
  return runs.reverse();
}

const RECAP_MESSAGES = 12;
const RECAP_CHARS = 1_500;

/** The message, after what was said last, when the old conversation is gone. Pure, for tests. */
export function withRecap(
  prompt: string,
  recap: { prompt: string; result: string | null }[],
  why = "This chat grew too long to continue as it was, so this is a new conversation.",
): string {
  if (recap.length === 0) return prompt;
  const cut = (t: string) => (t.length > RECAP_CHARS ? `${t.slice(0, RECAP_CHARS)}…` : t);
  return [
    `(${why} The latest messages, for context — do not answer them again:)`,
    "",
    ...recap.flatMap((r) => [`User: ${cut(r.prompt)}`, `You: ${cut(r.result ?? "")}`, ""]),
    "(The user's new message:)",
    "",
    prompt,
  ].join("\n");
}

async function runClaude(opts: {
  runId: string;
  botId: string;
  prompt: string;
  teammates: NexusTeammate[];
  resume: string | null;
  /** Claude Code's own /compact on the resumed session, nothing else. */
  compact?: boolean;
  token: string;
  project: { id: string; name: string } | null;
  claudeCredentialId: string | null;
  model: string | null;
  effort: string | null;
  /** A project conversation's own folder and port (spec 44); null = the project's folder. */
  workplace?: Workplace | null;
}): Promise<RunOutcome> {
  const claude = await resolveClaudeCodeToken(opts.claudeCredentialId);
  if (!claude) {
    return { ok: false, error: NO_CLAUDE_TOKEN };
  }
  const port = process.env.PORT || "3000";
  // The apps connected for this chat: their MCP servers join Nexus's own.
  const apps = await nexusApps(opts.botId);
  const mcpConfig = JSON.stringify({
    mcpServers: {
      ...apps.servers,
      nexus: {
        type: "http",
        url: `http://127.0.0.1:${port}/api/mcp`,
        headers: { Authorization: `Bearer ${opts.token}` },
      },
    },
  });
  const allowedTools = [...NEXUS_BUILTIN_TOOLS]
    .concat(
      toolsFor(NEXUS_SCOPES)
        .filter((t) => !NEXUS_TOOL_DENY.has(t.name))
        .map((t) => `mcp__nexus__${t.name}`),
    )
    // Every tool of a connected app (its own read-only setting still applies).
    .concat(Object.keys(apps.servers).map((id) => `mcp__${id}`));
  // In the project's folder, so its commands run where its code is; a chat
  // with no project (or no folder yet) in an empty one.
  const cwd =
    opts.workplace?.cwd ?? (await projectFolder(opts.project?.id ?? null)) ?? path.join(os.tmpdir(), "nexux-nexus-chat");
  fs.mkdirSync(cwd, { recursive: true });

  const env = nexusChatEnv(process.env, claude.token);
  env.CLAUDE_CONFIG_DIR = await nexusClaudeConfigDir();
  // A worktree's app has a port of its own: the default belongs to the checkout's.
  if (opts.workplace?.port) env.PORT = String(opts.workplace.port);
  // The session may have started under another config folder (Settings).
  const resume = carrySession(opts.resume, env.CLAUDE_CONFIG_DIR);
  // A local app's first `npx` downloads its server: give it time to come up.
  if (Object.values(apps.servers).some((s) => s.type === "stdio")) env.MCP_TIMEOUT ??= "120000";

  // The project's skills: in the instructions every time, and "/name" asks for one.
  const skills = opts.project ? await loadProjectSkills(opts.project.id) : [];
  const prompt = opts.compact ? opts.prompt : nexusSkillCommand(opts.prompt, skills.map((x) => x.name));

  // Attachments go inside the message: the chat has no file tools to open them.
  const message = opts.compact ? { text: prompt, blocks: null } : nexusMessage(opts.botId, prompt);
  const args = nexusClaudeArgs({
    prompt: message.blocks ? null : message.text,
    systemPrompt: [
      renderNexusSystemPrompt(opts.project, { fnpm: Boolean(fnpmPath()), apps }),
      renderNexusTeam(opts.teammates),
      renderProjectSkills(skills),
      opts.workplace?.note ?? null,
    ]
      .filter(Boolean)
      .join("\n\n"),
    mcpConfig,
    allowedTools,
    resume,
    model: opts.model,
    effort: opts.effort,
  });

  return new Promise<RunOutcome>((resolve) => {
    const child = spawn("claude", args, { cwd, env, stdio: [message.blocks ? "pipe" : "ignore", "pipe", "pipe"] });
    children.set(opts.runId, child);
    if (message.blocks && child.stdin) {
      child.stdin.end(JSON.stringify({ type: "user", message: { role: "user", content: message.blocks } }) + "\n");
    }
    let out = "";
    let err = "";
    let canceled = false;
    // Steps into the run's log (throttled), the reply so far into memory.
    let log = "";
    let logTimer: NodeJS.Timeout | null = null;
    const flushLog = () => {
      logTimer = null;
      void prisma.botRun.update({ where: { id: opts.runId }, data: { log: log.slice(-20_000) } }).catch(() => undefined);
    };
    const parser = createStreamParser(
      (line) => {
        log += line;
        logTimer ??= setTimeout(flushLog, 1000);
      },
      (draft) => setRunDraft(opts.runId, draft),
    );
    let done = false;
    let lingerTimer: NodeJS.Timeout | null = null;
    let timedOut: "idle" | "max" | null = null;
    const timeOut = (kind: "idle" | "max") => {
      timedOut ??= kind;
      endChild(child);
      // Whatever holds its output open, the message ends.
      setTimeout(() => finish(null, null), KILL_GRACE_MS * 2).unref?.();
    };
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(idleTimer);
      if (lingerTimer) clearTimeout(lingerTimer);
      children.delete(opts.runId);
      finishers.delete(opts.runId);
      parser.flush();
      if (logTimer) clearTimeout(logTimer);
      if (log) flushLog();
      // Nexus's own SIGTERM on a time limit is not the user's stop.
      if (stopping.delete(opts.runId) || (!timedOut && (signal === "SIGTERM" || signal === "SIGKILL"))) canceled = true;
      const outcome = { ...parseClaudeOutput(out, err, code, canceled), context: contextUse(out) };
      resolve(timedOut && !outcome.ok && !outcome.canceled ? { ...outcome, error: timeoutMessage(timedOut) } : outcome);
    };
    finishers.set(opts.runId, () => finish(null, null));
    let pending = "";
    child.stdout?.on("data", (d) => {
      out += d;
      idleTimer.refresh();
      parser.handleChunk(String(d));
      // Its result is the end of the message. Claude exits right after; if it
      // does not (something keeps it waiting), the reply still lands.
      pending += d;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      if (!lingerTimer && lines.some(isResultLine)) {
        lingerTimer = setTimeout(() => {
          endChild(child);
          finish(0, null);
        }, RESULT_LINGER_MS);
      }
    });
    child.stderr?.on("data", (d) => (err += d));
    const timer = setTimeout(() => timeOut("max"), RUN_MAX_MS);
    const idleTimer = setTimeout(() => timeOut("idle"), RUN_IDLE_MS);
    child.on("error", (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(idleTimer);
      children.delete(opts.runId);
      finishers.delete(opts.runId);
      resolve({ ok: false, error: `Could not start Claude Code: ${e.message}` });
    });
    child.on("close", finish);
  });
}

/** How long Claude may stay up after its result before the message is ended for it. */
const RESULT_LINGER_MS = 10_000;

/** A stream-json line that is the run's result. Pure, for tests. */
export function isResultLine(line: string): boolean {
  if (!line.includes('"result"')) return false;
  try {
    return (JSON.parse(line) as { type?: string }).type === "result";
  } catch {
    return false;
  }
}

/** `claude -p --output-format json` → the run's outcome. Pure, for tests. */
export function parseClaudeOutput(stdout: string, stderr: string, code: number | null, canceled = false): RunOutcome {
  if (canceled) return { ok: false, canceled: true };
  // stream-json: the outcome is the last `result` event — not simply the last
  // line, which after a stop can be any event (a "status" one read as the
  // error). Plain json output is one result object.
  const lines = stdout.trim().split("\n").filter(Boolean);
  const line =
    [...lines].reverse().find((l) => {
      try {
        const t = (JSON.parse(l) as { type?: string }).type;
        return t === "result" || t === undefined;
      } catch {
        return false;
      }
    }) ?? "";
  try {
    const j = JSON.parse(line) as {
      result?: string;
      is_error?: boolean;
      session_id?: string;
      total_cost_usd?: number;
      usage?: Record<string, unknown>;
      modelUsage?: Record<string, Record<string, unknown>>;
      subtype?: string;
      errors?: unknown[];
    };
    const ok = !j.is_error && j.subtype !== "error_during_execution" && typeof j.result === "string";
    // error_during_execution says nothing by itself; the reason is in `errors`.
    const reasons = (j.errors ?? []).filter((e): e is string => typeof e === "string" && e.trim() !== "").join(" ");
    return {
      ok,
      result: j.result,
      error: ok ? undefined : (j.result || reasons.slice(0, 400) || j.subtype || "Claude Code failed"),
      sessionId: j.session_id,
      costUsd: j.total_cost_usd,
      tokens: tokenUsage(j),
    };
  } catch {
    // Never the raw stream: stream-json lines are events, not an error to show.
    const readable = (t: string) =>
      t.trim().split("\n").filter((l) => l.trim() && !l.trim().startsWith("{"));
    const tail = (readable(stderr).length ? readable(stderr) : readable(stdout)).slice(-3).join(" ").slice(0, 400);
    return {
      ok: false,
      error: tail || (code === null ? "Claude Code stopped before finishing." : `Claude Code stopped before finishing (exit code ${code}).`),
    };
  }
}
