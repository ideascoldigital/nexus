// Bots (spec 31): AI teammates, each with its own ephemeral computer.
//
// A session is one container: started on the first prompt (or by hand), put
// to sleep (stopped, not deleted) when the user turns it off or after
// `idleMinutes` without a prompt, and woken as itself — same disk, browser
// sign-ins and Claude conversation — on the next one. Only a restart, a
// changed setup or deleting the bot gives it a new computer.
// Prompts queue per session and run strictly in order, each one resuming the
// session's Claude conversation. Everything runs in-process, like the dev
// console: the workers and abort handles live on globalThis so they survive
// HMR, and `recoverBots` settles what a previous process left behind.

import { randomBytes } from "crypto";
import { prisma, type BotSession } from "@nexux/db";
import {
  botReadiness,
  dockerAvailable,
  dockerHostKind,
  probeDockerEndpoint,
  launchBotContainer,
  listBotContainers,
  listRunningBotContainers,
  strayBotComputers,
  renderBotSystemPrompt,
  runBotPrompt,
  botScreenPort,
  botCalendarMcpServer,
  botDriveMcpServer,
  botSheetsMcpServer,
  botCallsMcpServer,
  botGmailMcpServer,
  botVaultMcpServer,
  writeBotCalendarScript,
  writeBotDriveScript,
  writeBotSheetsScript,
  writeBotCallsScript,
  writeBotGmailScript,
  writeBotVaultScripts,
  writeBotMcpConfig,
  syncBotSkills,
  stopBotClaudeRuns,
  stopBotContainer,
  setBotBrowserColor,
  sleepBotContainer,
  wakeBotContainer,
  botContainerConfig,
  botComputerFingerprint,
  botImageTag,
  botContainerPrefix,
} from "@nexux/sandbox";
import { tokenColumns } from "./token-columns";
import { detectNeedsInput, NEEDS_INPUT_MARKER } from "@/lib/agent-core";
import { parseChoices } from "@/lib/bot-choices";
import { collectBotFiles, removeBotFiles } from "@/lib/bot-files";
import { renderRestartedPrompt, restartedRun } from "@/lib/bot-restart";
import { deliverAttachments } from "@/lib/bot-uploads";
import { botSkillFiles } from "@/services/bot-skill-store";
import { withSkillCommand } from "@/lib/bot-skills";
import { connectorServersFor } from "@/services/connector-store";
import { APP_CONNECTORS, googleAppOf } from "@/lib/connectors";
import { announceRun } from "@/services/run-announce";
import { botCallSettings } from "@/services/run-calls";
import { probeColumns } from "@/lib/docker-endpoints";
import { isHostInstall } from "@/lib/host-update";
import { botNexusUrl, closeNexusReach } from "@/lib/bot-nexus-reach";
import { botScreenLocalPort, closeBotScreenForward } from "@/lib/bot-screen";
import { botMounts, botVolumes, botWorkdir, workspaceFolderFor } from "@/lib/bot-workspace";
import { seedComputer, shareFromComputer } from "@/lib/shared-cookies";
import { drivingPageMove, startPageWatch, type PageMove } from "@/lib/bot-page-watch";
import {
  type BotLink,
  findTeammate,
  handoffForClaude,
  handoffRun,
  linkNote,
  MAX_HANDOFF_HOPS,
  owedReply,
  parseBotLink,
  parseHandoffBlocks,
  renderHandoffPrompt,
  renderReplyPrompt,
  replyForClaude,
  replyRun,
} from "@/lib/bot-handoffs";
import { dueScheduled, mailForClaude, mailRun, parseMailState, renderMailPrompt } from "@/lib/bot-mail";
import { addressOf } from "@/lib/gmail";
import { dueTouches, parseTouchState, renderTouchPrompt, touchForClaude, touchRun } from "@/lib/bot-touch";
import { chainNote, handoffHop } from "@/lib/bot-chain";
import { chainForBot, channelForBot } from "@/services/teams";
import { validateBotMcpServers } from "@/lib/bot-mcp";
import { grantVault, revokeVault } from "@/lib/bot-vault-access";
import { createDraft, googleAccountsFor, sendMail } from "@/services/google";
import { botMayUse, FILLABLE, resolveSecretRefs, type VaultType } from "@/lib/vault-items";
import { applyRoutineSpecs, hostTimezone, nextRoutineRun } from "@/lib/bot-routine-store";
import { describeCron, parseRoutineBlocks, renderRoutinePrompt, splitReply } from "@/lib/bot-routines";
import {
  absolutizeNexusLinks,
  buildProgress,
  formatBuildProgress,
  hostAppUrl,
  promptHash,
  toContainerUrls,
  withEarlierContext,
  withRoutinesNote,
} from "@/lib/bot-view";
import { NO_CLAUDE_TOKEN } from "@/lib/claude-setup";
import { clearRunDraft, setRunDraft } from "@/lib/run-drafts";
import { resolveClaudeCodeToken } from "@/lib/sandbox-manager";
import { singleFlight } from "@/lib/single-flight";
import { cancelNexusRun, describeTeammate, enqueueNexusPrompt, isNexusBot, recoverNexusChats } from "@/lib/nexus-assistant";

export const ACTIVE_SESSION_STATUSES = ["starting", "ready"] as const;
/** A stopped computer that is kept, to wake as itself. Not active: it runs nothing. */
export const ASLEEP = "asleep";
const READY_TIMEOUT_MS = 3 * 60_000;
const READY_POLL_MS = 1500;
const RUN_TIMEOUT_MS = 45 * 60_000;
const REAPER_INTERVAL_MS = 60_000;
const LOG_LIMIT = 40_000;

const g = globalThis as unknown as {
  nexuxBotWorkers?: Set<string>;
  nexuxBotAborts?: Map<string, AbortController>;
  nexuxBotReaper?: NodeJS.Timeout;
  nexuxBotBootProgress?: Map<string, string>;
  nexuxHeldBusy?: boolean;
  nexuxBotOpening?: Map<string, Promise<BotSession>>;
};
/** One drain loop per session. */
const workers = (g.nexuxBotWorkers ??= new Set<string>());
/** Abort handle per running run — the stop button and session end use it. */
const aborts = (g.nexuxBotAborts ??= new Map<string, AbortController>());
/** Latest boot progress line per starting session — shown on the computer pane. */
const bootProgress = (g.nexuxBotBootProgress ??= new Map<string, string>());
/** A bot's computer being opened right now: one at a time, or two get made (singleFlight). */
const opening = (g.nexuxBotOpening ??= new Map<string, Promise<BotSession>>());

export function botBootProgress(sessionId: string): string | null {
  return bootProgress.get(sessionId) ?? null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function botContainerName(botId: string): string {
  return `${botContainerPrefix(botId)}${randomBytes(3).toString("hex")}`;
}

export async function activeSession(botId: string): Promise<BotSession | null> {
  return prisma.botSession.findFirst({
    where: { botId, status: { in: [...ACTIVE_SESSION_STATUSES] } },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Which daemon a bot's computers run on, and what to call it when something
 * goes wrong there. Read once per launch and copied onto the session, so every
 * path afterwards works from the row rather than re-joining (D-85).
 *
 * An endpoint row that has gone missing falls back to this machine, which is
 * also what `onDelete: SetNull` leaves behind — a bot is never stranded
 * because its endpoint was removed.
 */
async function botTarget(bot: {
  dockerEndpointId: string | null;
}): Promise<{ host: string | null; name: string | null }> {
  if (!bot.dockerEndpointId) return { host: null, name: null };
  const ep = await prisma.dockerEndpoint.findUnique({
    where: { id: bot.dockerEndpointId },
    select: { host: true, name: true },
  });
  return ep ? { host: ep.host, name: ep.name } : { host: null, name: null };
}

/** The mounts for a computer: this machine's folders, or volumes on its daemon. */
function mountsFor(bot: { id: string; name: string }, dockerHost: string | null) {
  return dockerHostKind(dockerHost) === "remote" ? botVolumes(bot) : botMounts(bot);
}

// ---- Session lifecycle ----------------------------------------------------------

/**
 * The bot's running session, or a new one. Returns at once: the container
 * boots in the background and the session flips to `ready` (or `error`).
 */
export async function startBotSession(botId: string): Promise<BotSession> {
  // Approving a batch of cards, the minute tick and a routine can all ask at
  // once; each would find no computer yet and make its own, on the same
  // browser profile, and the second one fails taking its queued work with it.
  const session = await singleFlight(opening, botId, () => openBotSession(botId));
  await takeHeldRuns(botId, session);
  return session;
}

async function openBotSession(botId: string): Promise<BotSession> {
  const existing = await activeSession(botId);
  if (existing) return existing;

  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) throw new Error("Bot not found");
  if (isNexusBot(bot)) throw new Error("The Nexus chat has no computer");
  const target = await botTarget(bot);
  if (target.host) {
    // The endpoint probe rather than `dockerAvailable`: both ask the daemon one
    // question, but only the probe keeps the answer. "Not answering" is the one
    // thing the user cannot act on — a changed host key, an untrusted one, a
    // daemon that is down, docker missing from that user's PATH and a machine
    // that is simply asleep all look identical until the stderr is shown.
    const probed = await probeDockerEndpoint(target.host);
    // The answer is written back to the endpoint, so Settings cannot sit on a
    // stale green while a bot is being told the same machine is unreachable.
    // Those two disagreeing is worse than either being wrong.
    if (bot.dockerEndpointId) {
      await prisma.dockerEndpoint
        .update({ where: { id: bot.dockerEndpointId }, data: probeColumns(probed) })
        .catch(() => undefined);
    }
    if (!probed.ok) {
      throw new Error(`"${target.name ?? target.host}" could not run this computer: ${probed.error}`);
    }
  } else if (isHostInstall()) {
    // A Nexus host has no Docker of its own (spec 27 phase 6), so "not
    // running" would send the user looking for a daemon that was never there.
    throw new Error(
      "This Nexus host has no Docker of its own — register the machine it runs on (or another) in Settings → Cloud → Docker endpoints, then pick it under the bot's Computer.",
    );
  } else if (!(await dockerAvailable())) {
    // Naming the endpoint matters the other way too: this message must only
    // ever be said about this machine's own Docker.
    throw new Error("Docker is not running — bots need it to start their computer");
  }
  const claude = await resolveClaudeCodeToken(bot.claudeCredentialId);
  if (!claude) {
    throw new Error(
      NO_CLAUDE_TOKEN,
    );
  }
  const config = botComputerFingerprint({
    image: botImageTag(),
    token: claude.token,
    mounts: mountsFor(bot, target.host),
    timezone: hostTimezone(),
  });

  // No session holds a computer of this bot, so one still running is a stray
  // (another Nexus on this Docker, a row that lost its container): it would
  // keep the browser profile the next one needs. Put it to sleep first.
  const running = (await listRunningBotContainers({ host: target.host })) ?? [];
  for (const name of strayBotComputers(running, botId)) {
    console.warn(`[bots] ${bot.name}: ${name} was still running with no session; putting it to sleep before starting its computer`);
    await sleepBotContainer(name, { host: target.host });
  }

  // Its own computer, asleep: wake it, when it is still what this bot would
  // be given now. Otherwise it is retired and a new one is made.
  const asleep = await prisma.botSession.findFirst({
    where: { botId, status: ASLEEP },
    orderBy: { createdAt: "desc" },
  });
  if (asleep) {
    const same =
      asleep.dockerHost === target.host &&
      (await botContainerConfig(asleep.containerName, { host: asleep.dockerHost })) === config;
    if (same) {
      const woken = await prisma.botSession.update({
        where: { id: asleep.id },
        data: { status: "starting", error: null, stoppedAt: null, lastActivityAt: new Date() },
      });
      void bootSession(woken.id, claude.token, { wake: true, config });
      return woken;
    }
    await retireAsleep(botId);
  }

  const session = await prisma.botSession.create({
    data: {
      botId,
      status: "starting",
      containerName: botContainerName(botId),
      dockerHost: target.host,
      vncPassword: randomBytes(6).toString("hex"),
    },
  });
  void bootSession(session.id, claude.token, { wake: false, config });
  return session;
}

/** Delete the bot's sleeping computers: the next one it gets is new. */
async function retireAsleep(botId: string): Promise<void> {
  const asleep = await prisma.botSession.findMany({ where: { botId, status: ASLEEP } });
  for (const s of asleep) {
    await stopBotContainer(s.containerName, { host: s.dockerHost });
    await prisma.botSession.update({ where: { id: s.id }, data: { status: "stopped" } });
  }
}

async function bootSession(
  sessionId: string,
  claudeToken: string,
  opts: { wake: boolean; config: string },
): Promise<void> {
  const session = await prisma.botSession.findUnique({ where: { id: sessionId }, include: { bot: true } });
  if (!session) return;
  const target = { host: session.dockerHost };
  let build = { step: null as string | null, line: null as string | null };
  bootProgress.set(sessionId, opts.wake ? "Waking the computer…" : "Preparing the computer…");
  try {
    const { vncPort } = opts.wake
      ? await wakeBotContainer(session.containerName, target)
      : await launchBotContainer({
          name: session.containerName,
          target,
          env: {
            CLAUDE_CODE_OAUTH_TOKEN: claudeToken,
            VNC_PASSWORD: session.vncPassword ?? "",
            // The user's clock, not the image's UTC: the desktop, the browser
            // and every command in it (also part of the fingerprint above).
            TZ: hostTimezone(),
          },
          // The shared workspace and its browser profile outlive the computer.
          mounts: mountsFor(session.bot, session.dockerHost),
          config: opts.config,
          onLog: (chunk) => {
            build = buildProgress(build, chunk);
            if (build.step || build.line) bootProgress.set(sessionId, formatBuildProgress(build));
          },
        });
    // What goes on the row is the port on *this* machine: the published one for
    // a local daemon, an SSH forward's for a remote one.
    const localPort = await botScreenLocalPort({
      sessionId,
      dockerHost: session.dockerHost,
      remotePort: vncPort,
    });
    if (localPort === null) throw new Error("could not forward the computer's screen from the endpoint");
    await prisma.botSession.update({ where: { id: sessionId }, data: { vncPort: localPort } });
    bootProgress.set(sessionId, "Waiting for the desktop and Chromium to come up…");

    const deadline = Date.now() + READY_TIMEOUT_MS;
    for (;;) {
      // Ended by the user while booting: the stop path already cleaned up.
      const current = await prisma.botSession.findUnique({ where: { id: sessionId } });
      if (!current || current.status !== "starting") {
        await stopBotContainer(session.containerName, target);
        return;
      }
      const state = await botReadiness(session.containerName, target);
      if (state === "ready") break;
      if (typeof state === "object") throw new Error(state.failed);
      if (Date.now() > deadline) throw new Error("the desktop did not come up in 3 minutes");
      await sleep(READY_POLL_MS);
    }

    // Its colour on the browser's frame, so each bot's screen is told apart.
    await setBotBrowserColor(session.containerName, session.bot.color, target).catch((err) =>
      console.warn("[bots] could not colour the browser:", err instanceof Error ? err.message : err),
    );
    // The team's sign-ins, before the first task runs.
    bootProgress.set(sessionId, "Signing in like the rest of the team…");
    await seedComputer(session.botId, session.containerName, session.dockerHost).catch((err) =>
      console.warn("[bots] could not seed sign-ins:", err instanceof Error ? err.message : err),
    );
    await prisma.botSession.update({
      where: { id: sessionId },
      data: { status: "ready", lastActivityAt: new Date() },
    });
    kickBotWorker(sessionId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await stopBotContainer(session.containerName, target);
    const current = await prisma.botSession.findUnique({ where: { id: sessionId }, select: { status: true } });
    if (opts.wake && current?.status === "starting") {
      // It would not wake: a new computer in its place, for the same prompts.
      // A new computer means a fresh Claude (it gets the recent chat).
      console.warn("[bots] could not wake the computer, making a new one:", message);
      await prisma.botSession.update({
        where: { id: sessionId },
        data: { claudeSessionId: null, systemPromptHash: null },
      });
      await bootSession(sessionId, claudeToken, { ...opts, wake: false });
      return;
    }
    // Another computer of this bot is up or coming up: what waited on this one
    // goes there instead of ending in error with it.
    const other = await prisma.botSession.findFirst({
      where: { botId: session.botId, id: { not: sessionId }, status: { in: [...ACTIVE_SESSION_STATUSES] } },
      orderBy: { createdAt: "desc" },
    });
    if (other) {
      const moved = await prisma.botRun.updateMany({
        where: { sessionId, status: "queued" },
        data: { sessionId: other.id },
      });
      if (moved.count && other.status === "ready") kickBotWorker(other.id);
    }
    await endSession(sessionId, "error", `Could not start the computer: ${message}`);
  } finally {
    bootProgress.delete(sessionId);
  }
}

/**
 * You are on the computer (its screen is open in the dashboard): that is
 * activity, so the idle reaper leaves it alone. Called as a heartbeat.
 */
/** A new colour for the bot reaches its browser now, when its computer is up. */
export async function applyBotBrowserColor(botId: string): Promise<void> {
  const session = await prisma.botSession.findFirst({
    where: { botId, status: "ready" },
    include: { bot: { select: { color: true } } },
  });
  if (!session) return;
  await setBotBrowserColor(session.containerName, session.bot.color, { host: session.dockerHost }).catch((err) =>
    console.warn("[bots] could not colour the browser:", err instanceof Error ? err.message : err),
  );
}

export async function touchBotSession(
  botId: string,
  opts: { driving?: boolean } = {},
): Promise<{ alive: boolean; pageMoved: PageMove | null }> {
  // The user is on the screen themselves: the page watch doesn't wake the bot
  // under their hands, and says where the browser went so the screen can offer
  // to hand it back (bot-page-watch.ts).
  const pageMoved = opts.driving ? drivingPageMove(botId) : null;
  const touched = await prisma.botSession.updateMany({
    where: { botId, status: { in: [...ACTIVE_SESSION_STATUSES] } },
    data: { lastActivityAt: new Date() },
  });
  // You may be signing in by hand right now: share it without waiting for a task.
  const last = lastShare.get(botId) ?? 0;
  if (touched.count > 0 && Date.now() - last > SHARE_EVERY_MS) {
    lastShare.set(botId, Date.now());
    const s = await prisma.botSession.findFirst({ where: { botId, status: "ready" } });
    if (s) void shareSignIns(botId, s.containerName, s.dockerHost);
  }
  return { alive: touched.count > 0, pageMoved };
}

const SHARE_EVERY_MS = 30_000;
const lastShare = ((globalThis as unknown as { nexuxLastShare?: Map<string, number> }).nexuxLastShare ??= new Map());

/**
 * Shared sign-ins (shared-cookies.ts): take what changed in this computer's
 * browser to the team and to every other awake computer. Best effort — a
 * failure never stops a bot.
 */
export async function shareSignIns(
  botId: string,
  container: string,
  dockerHost: string | null = null,
): Promise<void> {
  try {
    const others = await prisma.botSession.findMany({
      where: { status: "ready", botId: { not: botId } },
      select: { botId: true, containerName: true, dockerHost: true },
    });
    await shareFromComputer(
      botId,
      container,
      others.map((o) => ({
        botId: o.botId,
        container: o.containerName,
        dockerHost: o.dockerHost,
      })),
      dockerHost,
    );
  } catch (err) {
    console.warn("[bots] could not share sign-ins:", err instanceof Error ? err.message : err);
  }
}

/**
 * Settle a session and everything still pending on it. `keepQueued` leaves what
 * had not started yet held for the next computer (a Nexus restart, which the
 * user did not ask to lose work in).
 */
async function endSession(
  sessionId: string,
  status: "stopped" | "error" | typeof ASLEEP,
  error?: string,
  opts: { keepQueued?: boolean } = {},
): Promise<void> {
  // Every way a session ends passes through here, so this is the one place the
  // screen forward has to be dropped. A no-op when the daemon was local.
  closeBotScreenForward(sessionId);
  // Read before the row is closed: which daemon this computer was on decides
  // whether the endpoint's return tunnel still has a user.
  const ended = await prisma.botSession.findUnique({
    where: { id: sessionId },
    select: { dockerHost: true },
  });
  const now = new Date();
  await prisma.botSession.updateMany({
    where: { id: sessionId, status: { in: [...ACTIVE_SESSION_STATUSES] } },
    data: { status, error: error ?? null, stoppedAt: now },
  });
  await prisma.botRun.updateMany({
    where: { sessionId, status: { in: opts.keepQueued ? ["running"] : ["queued", "running"] } },
    data: {
      status: status === "error" ? "error" : "canceled",
      error: status === "error" ? (error ?? "The session failed") : null,
      finishedAt: now,
    },
  });
  // The return tunnel belongs to the endpoint, not to this session: it goes
  // only once the last computer there is gone (D-88).
  const host = ended?.dockerHost;
  if (host) {
    const others = await prisma.botSession.count({
      where: { dockerHost: host, status: { in: [...ACTIVE_SESSION_STATUSES] } },
    });
    if (others === 0) await closeNexusReach(host).catch(() => undefined);
  }
}

/**
 * Turn the bot's computer off. Anything queued or running is canceled.
 * By default it sleeps — stopped, kept, and woken as itself by the next
 * prompt. `delete` throws it away (a restart, or the bot being deleted),
 * along with any computer already asleep.
 */
export async function stopBotSession(botId: string, opts: { delete?: boolean } = {}): Promise<void> {
  const sessions = await prisma.botSession.findMany({
    where: { botId, status: { in: [...ACTIVE_SESSION_STATUSES] } },
  });
  for (const s of sessions) {
    // Last chance to keep what was signed into on this computer.
    if (s.status === "ready") await shareSignIns(botId, s.containerName, s.dockerHost);
    // A computer still booting has nothing worth keeping.
    const keep = !opts.delete && s.status === "ready";
    // Settle first so the worker and the booter both see the session gone.
    await endSession(s.id, keep ? ASLEEP : "stopped");
    const running = await prisma.botRun.findMany({
      where: { sessionId: s.id },
      select: { id: true },
    });
    for (const r of running) aborts.get(r.id)?.abort();
    const target = { host: s.dockerHost };
    if (keep) {
      await stopBotClaudeRuns(s.containerName, target).catch(() => undefined);
      await sleepBotContainer(s.containerName, target);
    } else {
      await stopBotContainer(s.containerName, target);
    }
  }
  if (opts.delete) await retireAsleep(botId);
}

/**
 * A new computer for the bot, now (spec 37): the old one is deleted and a
 * fresh one boots. The conversation is kept — a new computer means a fresh
 * Claude, which gets the recent chat as context like any other new computer.
 *
 * What was queued survives the swap, re-pointed at the new session rather than
 * dropped: the user restarting a wedged machine (or the bot asking to) did not
 * ask to lose the work waiting behind it. Anything that was *running* cannot
 * survive — its Claude died with the container — and ends canceled.
 */
export async function restartBotSession(
  botId: string,
  opts: { reason?: string | null; announce?: boolean } = {},
): Promise<BotSession> {
  const queued = await prisma.botRun.findMany({
    where: { botId, status: "queued" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  // Deletes the computer (keeping the team's sign-ins) and settles the session,
  // which cancels those runs; they are put back on the new session below.
  await stopBotSession(botId, { delete: true });
  const session = await startBotSession(botId);
  if (queued.length) {
    await prisma.botRun.updateMany({
      where: { id: { in: queued.map((q) => q.id) } },
      data: { sessionId: session.id, status: "queued", error: null, finishedAt: null },
    });
  }
  // The bot asked for this itself: it gets a word on the new machine so it can
  // check what it restarted for and carry on. Queued last, behind the rest.
  if (opts.announce) {
    await prisma.botRun.create({
      data: {
        botId,
        sessionId: session.id,
        prompt: renderRestartedPrompt(opts.reason ?? null),
        status: "queued",
      },
    });
  }
  // No kick: the worker starts when the computer reports ready (bootSession).
  return session;
}

/**
 * Forget the conversation so far (spec 37). Claude's memory lives in the
 * container and Nexus cannot reach into it, so clearing is two things: the
 * session stops resuming that Claude conversation, and nothing said before
 * this moment is replayed to the fresh one. The computer is left alone —
 * files, open pages and sign-ins are untouched — and the chat keeps every
 * message, with a line where the memory ends.
 *
 * Recorded on the bot rather than on the session, so a clear while the
 * computer is asleep still holds for the next one.
 */
export async function clearBotContext(botId: string): Promise<Date> {
  const clearedAt = new Date();
  await prisma.bot.update({ where: { id: botId }, data: { contextClearedAt: clearedAt } });
  await prisma.botSession.updateMany({
    // "host": the Nexus chat's session (spec 39), which has no computer.
    where: { botId, status: { in: [...ACTIVE_SESSION_STATUSES, ASLEEP, "host"] } },
    data: { claudeSessionId: null, systemPromptHash: null },
  });
  // A project's chat keeps a memory per conversation (spec 44).
  await prisma.botConversation.updateMany({ where: { botId }, data: { claudeSessionId: null } });
  return clearedAt;
}

/**
 * Delete the conversation itself: every message, and the files the bot handed
 * over in them. The bot forgets too (a chat the user cannot see is not context
 * the bot should still be working from). Routines, sign-ins and the shared
 * workspace stay — they are not part of the chat.
 */
export async function deleteBotConversation(botId: string): Promise<number> {
  // Stop first: a run that finishes after the delete would write its reply
  // into a conversation the user emptied.
  const pending = await prisma.botRun.findMany({
    where: { botId, status: { in: ["queued", "running"] } },
    select: { id: true },
  });
  for (const r of pending) await cancelBotRun(botId, r.id);
  await clearBotContext(botId);
  const { count } = await prisma.botRun.deleteMany({ where: { botId } });
  // Its conversations go with it; the next message starts a new one.
  await prisma.botConversation.deleteMany({ where: { botId } });
  removeBotFiles(botId);
  return count;
}

// ---- Prompts --------------------------------------------------------------------

/**
 * Queue a prompt; boots the computer first when the bot has none running.
 *
 * When the computer cannot start (Docker is off, its machine is asleep) this
 * throws, so a person who is typing sees why. `hold` is for prompts nobody is
 * there to send again — a teammate's message, an answer coming back, a routine:
 * they wait in the bot's chat and `deliverHeldRuns` hands them over.
 */
export async function enqueueBotPrompt(
  botId: string,
  prompt: string,
  opts: { hold?: boolean; conversationId?: string | null } = {},
) {
  // The Nexus chat has no computer: its messages run on this machine.
  const kind = await prisma.bot.findUnique({ where: { id: botId }, select: { kind: true } });
  if (kind && isNexusBot(kind)) return enqueueNexusPrompt(botId, prompt, { conversationId: opts.conversationId });
  let session: BotSession;
  try {
    session = await startBotSession(botId);
  } catch (err) {
    if (!opts.hold || !kind) throw err;
    return holdRun(botId, prompt, err instanceof Error ? err.message : String(err));
  }
  const run = await prisma.botRun.create({
    data: { botId, sessionId: session.id, prompt, status: "queued" },
  });
  await prisma.botSession.update({
    where: { id: session.id },
    data: { lastActivityAt: new Date() },
  });
  if (session.status === "ready") kickBotWorker(session.id);
  return run;
}

// A held run is a queued one whose session has no computer up. It needs no state
// of its own: the chat already shows it, Cancel already works on it, and a
// routine already counts it as pending. `error` says what it is waiting for.
const HELD = {
  status: "queued",
  session: { status: { notIn: [...ACTIVE_SESSION_STATUSES, "host"] } },
};

async function holdRun(botId: string, prompt: string, reason: string) {
  const last =
    (await prisma.botSession.findFirst({
      where: { botId, status: { notIn: [...ACTIVE_SESSION_STATUSES, "host"] } },
      orderBy: { createdAt: "desc" },
    })) ??
    // A bot that never had a computer: a row to hang the run on.
    (await prisma.botSession.create({
      data: { botId, status: "stopped", containerName: botContainerName(botId), stoppedAt: new Date() },
    }));
  console.warn(`[bots] message held until its computer can start: ${reason}`);
  return prisma.botRun.create({
    data: { botId, sessionId: last.id, prompt, status: "queued", error: reason },
  });
}

/** Its computer is coming up: what was held goes to it, in the order it arrived. */
async function takeHeldRuns(botId: string, session: BotSession): Promise<void> {
  const { count } = await prisma.botRun.updateMany({
    where: {
      botId,
      OR: [HELD, { status: "queued", sessionId: session.id, error: { not: null } }],
    },
    data: { sessionId: session.id, error: null },
  });
  if (count && session.status === "ready") kickBotWorker(session.id);
}

/** Try again to start the computer of every bot with something held. */
export async function deliverHeldRuns(): Promise<number> {
  // An endpoint that does not answer takes longer than a tick to say so.
  if (g.nexuxHeldBusy) return 0;
  g.nexuxHeldBusy = true;
  try {
    const waiting = await prisma.botRun.findMany({ where: HELD, distinct: ["botId"], select: { botId: true } });
    let started = 0;
    for (const { botId } of waiting) {
      try {
        await startBotSession(botId);
        started++;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        await prisma.botRun.updateMany({ where: { botId, ...HELD }, data: { error: reason } });
      }
    }
    return started;
  } finally {
    g.nexuxHeldBusy = false;
  }
}

/** Cancel a queued prompt or stop a running one. */
export async function cancelBotRun(botId: string, runId: string): Promise<boolean> {
  const run = await prisma.botRun.findFirst({ where: { id: runId, botId } });
  if (!run) return false;
  if (run.status === "queued") {
    await prisma.botRun.updateMany({
      where: { id: runId, status: "queued" },
      data: { status: "canceled", finishedAt: new Date() },
    });
    return true;
  }
  if (run.status === "running") {
    if (cancelNexusRun(runId)) return true;
    aborts.get(runId)?.abort();
    return true;
  }
  return false;
}

export function kickBotWorker(sessionId: string): void {
  if (workers.has(sessionId)) return;
  workers.add(sessionId);
  void drain(sessionId).finally(() => workers.delete(sessionId));
}

async function drain(sessionId: string): Promise<void> {
  for (;;) {
    const session = await prisma.botSession.findUnique({
      where: { id: sessionId },
      include: { bot: true },
    });
    if (!session || session.status !== "ready") return;
    const run = await prisma.botRun.findFirst({
      where: { sessionId, status: "queued" },
      orderBy: { createdAt: "asc" },
    });
    if (!run) return;

    const claimed = await prisma.botRun.updateMany({
      where: { id: run.id, status: "queued" },
      data: { status: "running", startedAt: new Date() },
    });
    if (claimed.count === 0) continue;

    // Claude Code keeps a session's first system prompt on --resume, so when
    // the instructions changed (an edit in Settings, a Nexus update) the bot
    // starts a fresh Claude session — on the same computer — instead.

    // Teammates it can hand work to are its workspace's (D-87): the roster in
    // the system prompt and the delivery in deliverHandoffs must name the same
    // bots, or the bot writes a handoff to someone it cannot reach.
    const team = await prisma.bot.findMany({
      where: { id: { not: session.botId }, workspaceId: session.bot.workspaceId },
      orderBy: { createdAt: "asc" },
      select: { name: true, role: true, kind: true, project: { select: { name: true } } },
    });
    // Its own MCP servers, as saved (validated on save; re-checked in case of hand edits).
    const own = validateBotMcpServers(session.bot.mcpServers);
    // The vault (spec 32): entries this bot may use. {{secret:name}} in its MCP
    // servers resolve now, at the moment they go into its computer; logins,
    // cards and contacts it uses through the vault MCP server, never reading them.
    const vault = (await prisma.vaultItem.findMany({ orderBy: [{ type: "asc" }, { name: "asc" }] })).filter((v) =>
      botMayUse(v, session.botId),
    );
    const secretOf = (name: string) => {
      const v = vault.find((x) => x.type === "secret" && x.name === name);
      const value = (v?.secret as { value?: unknown } | undefined)?.value;
      return typeof value === "string" ? value : null;
    };
    const resolved = own.ok && own.servers ? resolveSecretRefs(own.servers, secretOf) : null;
    // Connected apps (spec 35) it may use; its own server of the same name wins.
    const connected = await connectorServersFor(session.botId).catch((err) => {
      console.warn(`[bots] ${session.bot.name}: connectors not loaded:`, err instanceof Error ? err.message : err);
      return {};
    });
    const merged = { ...connected, ...(resolved?.servers ?? {}) };
    const mcpServers = Object.keys(merged).length ? merged : null;
    for (const m of resolved?.missing ?? []) {
      console.warn(`[bots] ${session.bot.name}: MCP server "${m.server}" skipped — no vault secret "${m.secret}" it may use`);
    }
    const fillable = vault.filter((v) => (FILLABLE[v.type as VaultType] ?? []).length > 0);
    // Nexus as *this* computer reaches it: itself when the daemon is here, a
    // return tunnel when it is on another machine (D-88). A computer that
    // cannot reach Nexus is not a failure to start — it just does its work
    // without the vault, and says so in the log rather than letting the bot
    // discover it as "fetch failed" halfway through a task.
    let nexusUrl = hostAppUrl();
    let nexusReachable = true;
    try {
      nexusUrl = await botNexusUrl(session.dockerHost);
    } catch (err) {
      nexusReachable = false;
      console.warn(`[bots] ${session.bot.name}: ${err instanceof Error ? err.message : err}`);
    }
    // Gmail (spec 34) and Calendar (spec 36) through the connector: only when
    // this computer can reach Nexus, since every call goes through it.
    const googleFor = (app: "gmail" | "calendar" | "drive" | "sheets") =>
      nexusReachable
        ? googleAccountsFor(session.botId, app).catch((err) => {
            console.warn(`[bots] ${session.bot.name}: ${app} accounts not loaded:`, err instanceof Error ? err.message : err);
            return [];
          })
        : Promise.resolve([]);
    const [gmail, calendar, drive, sheets] = await Promise.all([googleFor("gmail"), googleFor("calendar"), googleFor("drive"), googleFor("sheets")]);
    // Phone calls (D-123): the call tool, when calls are set up and this bot may call.
    const canCall = nexusReachable && (await botCallSettings(session.botId).then((c) => c.allowed).catch(() => false));
    // The channel its team gave it (spec 43), so it writes cards instead of sending.
    const channel = await channelForBot(session.botId).catch(() => null);
    const systemPrompt = renderBotSystemPrompt({
      name: session.bot.name,
      role: session.bot.role,
      instructions: session.bot.instructions,
      needsInputMarker: NEEDS_INPUT_MARKER,
      timezone: hostTimezone(),
      hostAppUrl: nexusUrl,
      // Project chats too, described by their project, so it knows who does what.
      teammates: team.map((t) => ({ name: t.name, role: describeTeammate(t) })),
      workspaceFolder: workspaceFolderFor(session.bot.name),
      mcpServers: mcpServers ? Object.keys(mcpServers) : [],
      skippedMcp: resolved?.missing.map((m) => `${m.server} (needs the vault secret "${m.secret}")`) ?? [],
      vault: fillable.map((v) => ({
        type: v.type,
        name: v.name,
        websites: Array.isArray(v.websites) ? (v.websites as string[]) : [],
        username: v.username,
        hint: v.hint,
      })),
      gmail: gmail.map((a) => a.email),
      calendar: calendar.map((a) => a.email),
      drive: drive.map((a) => a.email),
      sheets: sheets.map((a) => a.email),
      // Catalog apps it lacks, which it can ask for with a connect card. The
      // Google apps go through Nexus, so only when this computer reaches it.
      ...(channel ? { channel } : {}),
      connectable: APP_CONNECTORS.filter((c) =>
        c.kind === "mcp"
          ? !mcpServers?.[c.id]
          : nexusReachable && !{ gmail, calendar, drive, sheets }[googleAppOf(c.id) ?? "gmail"].length,
      ).map((c) => ({ id: c.id, name: c.name, tagline: c.tagline })),
    });
    const sysHash = promptHash(systemPrompt);
    const resume =
      session.claudeSessionId && session.systemPromptHash === sysHash ? session.claudeSessionId : null;

    // A fresh Claude session (new computer, new instructions, or a cleared
    // conversation): hand it the recent chat. Cleared cuts that short — what
    // the user told it to forget is not replayed (spec 37).
    const clearedAt = session.bot.contextClearedAt;
    let prompt = run.prompt;
    if (!resume) {
      const history = await prisma.botRun.findMany({
        where: {
          botId: session.botId,
          status: "completed",
          id: { not: run.id },
          ...(clearedAt ? { createdAt: { gt: clearedAt } } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 6,
        select: { prompt: true, result: true },
      });
      prompt = withEarlierContext(
        run.prompt,
        history.reverse().map((h) => ({ ...h, prompt: toContainerUrls(h.prompt) })),
        700,
        clearedAt && clearedAt > session.createdAt
          ? "cleared"
          : session.claudeSessionId
            ? "memory"
            : "computer",
      );
    }
    prompt = withRoutinesNote(
      prompt,
      await prisma.botRoutine.findMany({
        where: { botId: session.botId },
        orderBy: { createdAt: "asc" },
        select: { name: true, cron: true, enabled: true },
      }),
    );

    // A teammate's message reads as one (not as the user), and files it
    // handed over are downloadable from the container.
    const incoming = handoffRun(run.prompt);
    if (incoming) prompt = prompt.replace(run.prompt, handoffForClaude(incoming));
    // A teammate's answer to something this bot asked for: continue the task.
    const answer = replyRun(run.prompt);
    if (answer) prompt = prompt.replace(run.prompt, replyForClaude(answer));
    // The user approved an email on its card: send (or save) it as written.
    const mail = mailRun(run.prompt);
    if (mail) prompt = prompt.replace(run.prompt, mailForClaude(mail));
    // The user approved a message on its card (spec 43): send it on its channel,
    // as written, and write the touch down.
    const touch = touchRun(run.prompt);
    if (touch) prompt = prompt.replace(run.prompt, touchForClaude(touch.touch));
    // Skills it has loaded (spec 38), read from the library now so an edit
    // there reaches the next prompt. A skill that cannot be read is skipped.
    const skills = await botSkillFiles(session.botId).catch((err) => {
      console.warn(`[bots] ${session.bot.name}: skills not loaded:`, err instanceof Error ? err.message : err);
      return null;
    });
    const skillNames = (skills ?? []).map((s) => s.name);
    // Files the user attached: copied into the computer, read by path. A
    // message that starts with "/<skill>" asks for that skill by name.
    if (prompt.includes(run.prompt)) {
      const delivered = await deliverAttachments({
        botId: session.botId,
        prompt: run.prompt,
        container: session.containerName,
        dockerHost: session.dockerHost,
        workdir: botWorkdir(session.bot.name),
      }).catch((err) => {
        console.warn("[bots] could not deliver attachments:", err instanceof Error ? err.message : err);
        return run.prompt;
      });
      const own = withSkillCommand(delivered, skillNames);
      if (own !== run.prompt) prompt = prompt.replace(run.prompt, () => own);
    }
    // Who to wake when this is done (D-130). Not on a send the user approved:
    // that turn is one message going out.
    const chain = mail || touch ? null : await chainForBot(session.botId).catch(() => null);
    const pass = chain && chainNote(chain, session.bot.name);
    if (pass) prompt = `${prompt}\n\n${pass}`;
    // A link to a chat or one of its conversations: how to write to it.
    const linked = mail || touch ? null : linkNote(run.prompt);
    if (linked) prompt = `${prompt}\n\n${linked}`;
    // Links to the user's machine, reachable from the container.
    prompt = absolutizeNexusLinks(toContainerUrls(prompt, nexusUrl), nexusUrl);

    const abort = new AbortController();
    aborts.set(run.id, abort);
    // Filled from the reply below, acted on once this iteration is done.
    let restart: { reason: string | null } | null = null;
    // The reply stopped to ask the user (the marker line, not a choices card).
    let asked = false;
    // The page its browser was on when it last looked: what it asked about.
    let seenUrl: string | null = null;
    const log = createRunLog(run.id);
    // Valid only while this prompt runs.
    const vaultToken = fillable.length || gmail.length || calendar.length || drive.length || sheets.length || canCall ? grantVault({
          botId: session.botId,
          runId: run.id,
          container: session.containerName,
          dockerHost: session.dockerHost,
        }) : null;
    try {
      // Rewritten every prompt too: a skill loaded or dropped applies on the next message.
      // Not reading the library (null) leaves the computer's skills as they were.
      if (skills) {
        await syncBotSkills(session.containerName, skills, { host: session.dockerHost }).catch((err) => {
          console.warn(`[bots] ${session.bot.name}: skills not written:`, err instanceof Error ? err.message : err);
        });
      }
      // Rewritten every prompt, so a settings change applies on the next message.
      let userMcp = false;
      try {
        const servers: Record<string, unknown> = { ...(mcpServers ?? {}) };
        if (vaultToken && nexusReachable && fillable.length) {
          await writeBotVaultScripts(session.containerName, { host: session.dockerHost });
          servers.vault = botVaultMcpServer({ nexusUrl, botId: session.botId, token: vaultToken });
        }
        if (vaultToken && gmail.length) {
          await writeBotGmailScript(session.containerName, { host: session.dockerHost });
          servers.gmail = botGmailMcpServer({ nexusUrl, botId: session.botId, token: vaultToken });
        }
        if (vaultToken && calendar.length) {
          await writeBotCalendarScript(session.containerName, { host: session.dockerHost });
          servers.calendar = botCalendarMcpServer({ nexusUrl, botId: session.botId, token: vaultToken });
        }
        if (vaultToken && drive.length) {
          await writeBotDriveScript(session.containerName, { host: session.dockerHost });
          servers.drive = botDriveMcpServer({ nexusUrl, botId: session.botId, token: vaultToken });
        }
        if (vaultToken && sheets.length) {
          await writeBotSheetsScript(session.containerName, { host: session.dockerHost });
          servers.sheets = botSheetsMcpServer({ nexusUrl, botId: session.botId, token: vaultToken });
        }
        if (vaultToken && canCall) {
          await writeBotCallsScript(session.containerName, { host: session.dockerHost });
          servers.calls = botCallsMcpServer({ nexusUrl, botId: session.botId, token: vaultToken });
        }
        const any = Object.keys(servers).length > 0;
        await writeBotMcpConfig(session.containerName, any ? servers : null, {
          host: session.dockerHost,
        });
        userMcp = any;
      } catch (err) {
        console.warn(`[bots] ${session.bot.name}: MCP servers not loaded:`, err instanceof Error ? err.message : err);
      }
      const result = await runBotPrompt(prompt, {
        container: session.containerName,
        target: { host: session.dockerHost },
        systemPrompt,
        resumeSessionId: resume,
        model: session.bot.model,
        effort: session.bot.effort,
        userMcp,
        cwd: botWorkdir(session.bot.name),
        onLog: log.sink,
        onDraft: (draft) => setRunDraft(run.id, draft),
        onPage: (url) => void (seenUrl = url),
        timeoutMs: RUN_TIMEOUT_MS,
        signal: abort.signal,
      });
      await log.close();
      // Files the reply hands over (outbox://…) come out of the computer now,
      // while it still exists, and the reply points at Nexus's copies.
      if (result.ok && result.result && !abort.signal.aborted) {
        result.result = await collectBotFiles({
          botId: session.botId,
          runId: run.id,
          container: session.containerName,
          dockerHost: session.dockerHost,
          text: result.result,
        }).catch((err) => {
          console.warn("[bots] could not collect files:", err instanceof Error ? err.message : err);
          return result.result!;
        });
      }
      const now = new Date();
      if (abort.signal.aborted) {
        await prisma.botRun.updateMany({
          where: { id: run.id, status: "running" },
          data: { status: "canceled", finishedAt: now },
        });
      } else {
        await prisma.botRun.updateMany({
          where: { id: run.id, status: "running" },
          data: {
            status: result.ok ? "completed" : "error",
            result: result.result ?? null,
            needsInput: result.ok && (detectNeedsInput(result.result) || parseChoices(result.result) !== null),
            error: result.ok ? null : (result.error ?? "The run failed"),
            costUsd: result.costUsd ?? null,
            ...tokenColumns(result.tokens),
            durationMs: result.durationMs ?? null,
            finishedAt: now,
          },
        });
      }
      // Saved: the chat shows the reply itself now, not the draft.
      clearRunDraft(run.id);
      // The reply may message teammates and create, change or remove routines.
      if (result.ok && !abort.signal.aborted) {
        const hop = (incoming?.hop ?? answer?.hop ?? 0) + 1;
        await deliverHandoffs({
          fromId: session.botId,
          fromName: session.bot.name,
          hop,
          sourceRunId: run.id,
          text: result.result ?? "",
        }).catch((err) => console.warn("[bots] handoff failed:", err instanceof Error ? err.message : err));
        // The sender asked for this answer back: hand it over so it can
        // continue — once it is an answer, not a question to the user (that
        // one waits for the run that finishes after they act).
        const owed = await prisma.botRun
          .findMany({
            where: { botId: session.botId, createdAt: { lt: run.createdAt } },
            orderBy: { createdAt: "desc" },
            take: 6,
            select: { prompt: true, result: true, createdAt: true },
          })
          .then((earlier) => owedReply({ prompt: run.prompt, result: result.result ?? null }, earlier, waitsOnUser));
        const replyHop = owed ? owed.hop + 1 : 0;
        if (owed && replyHop <= MAX_HANDOFF_HOPS) {
          const shown = splitReply(result.result);
          // Back to the conversation that asked, when the caller is a project's chat.
          const source = owed.sourceRunId
            ? await prisma.botRun.findUnique({ where: { id: owed.sourceRunId }, select: { conversationId: true } })
            : null;
          await enqueueBotPrompt(
            owed.fromId,
            renderReplyPrompt({
              teammateId: session.botId,
              teammateName: session.bot.name,
              hop: replyHop,
              answer: shown.body || "(no text)",
            }),
            { hold: true, conversationId: source?.conversationId ?? null },
          ).catch((err) => console.warn("[bots] reply back failed:", err instanceof Error ? err.message : err));
        }
        // Cards waiting for the person also go to their phone (Telegram buttons).
        void import("@/lib/telegram-approvals").then((m) => m.notifyRunApprovals(run.id)).catch(() => {});
        // A computer it asked to restart — but not one it asked for in answer
        // to a restart it already got.
        if (!restartedRun(run.prompt)) restart = splitReply(result.result).restart;
        asked = asksUser(result.result);
        const specs = parseRoutineBlocks(result.result).routines;
        if (specs.length) {
          const changes = await applyRoutineSpecs(session.botId, specs);
          for (const c of changes.filter((c) => c.action === "rejected")) {
            console.warn(`[bots] routine "${c.name}" rejected: ${c.reason}`);
          }
        }
      }
      await prisma.botSession.updateMany({
        where: { id: sessionId, status: "ready" },
        data: {
          lastActivityAt: now,
          ...(result.sessionId ? { claudeSessionId: result.sessionId, systemPromptHash: sysHash } : {}),
        },
      });
    } catch (err) {
      await log.close();
      clearRunDraft(run.id);
      await prisma.botRun.updateMany({
        where: { id: run.id, status: "running" },
        data: {
          status: "error",
          error: err instanceof Error ? err.message : String(err),
          finishedAt: new Date(),
        },
      });
    } finally {
      aborts.delete(run.id);
      revokeVault(vaultToken);
    }
    // Anything it signed into (or out of) during the task reaches the team.
    await shareSignIns(session.botId, session.containerName, session.dockerHost);
    // A long task that ended: the user may want a call or a WhatsApp about it.
    announceRun(run.id);

    // It asked the user and sleeps until they answer: if what it asked for
    // happens outside the chat (a sign-in approved on their phone), its
    // browser moves on, and that wakes it.
    if (asked && !restart) {
      await startPageWatch({
        botId: session.botId,
        sessionId,
        runId: run.id,
        container: session.containerName,
        dockerHost: session.dockerHost,
        seenUrl,
        wake: (p) => enqueueBotPrompt(session.botId, p),
      }).catch((err) => console.warn("[bots] page watch not armed:", err instanceof Error ? err.message : err));
    }

    // The reply asked for a fresh computer (spec 37). Last, once the reply and
    // its files are safely out of the container this deletes. Never in answer
    // to a restart of its own, so a bot that believes a restart will fix
    // things cannot spin on it.
    if (restart) {
      await restartBotSession(session.botId, { reason: restart.reason, announce: true }).catch((err) =>
        console.warn("[bots] restart failed:", err instanceof Error ? err.message : err),
      );
      // This session is gone; the new one's worker starts when it is ready.
      return;
    }
  }
}

/** Throttled live log: one DB write per second at most, tail-capped. */
/** A reply that stops to ask the user (the input-marker line). */
function asksUser(result: string | null | undefined): boolean {
  return (result ?? "").split("\n").some((l) => l.trim().startsWith(NEEDS_INPUT_MARKER));
}

/** It waits on the user: a question to them, or a decision card. */
function waitsOnUser(result: string | null): boolean {
  return asksUser(result) || parseChoices(result) !== null;
}

function createRunLog(runId: string) {
  let full = "";
  let timer: NodeJS.Timeout | null = null;
  let writing = Promise.resolve();
  const flush = () => {
    timer = null;
    const snapshot = full;
    writing = writing.then(() =>
      prisma.botRun
        .update({ where: { id: runId }, data: { log: snapshot } })
        .then(() => undefined)
        .catch(() => undefined),
    );
  };
  return {
    sink(chunk: string) {
      full = (full + chunk).slice(-LOG_LIMIT);
      if (!timer) timer = setTimeout(flush, 1000);
    },
    async close() {
      if (timer) clearTimeout(timer);
      flush();
      await writing;
    },
  };
}

// ---- Teammates ---------------------------------------------------------------------

/**
 * Queue each handoff in a reply on the teammate it names, held there while its
 * computer cannot start. Unknown names and
 * chains past MAX_HANDOFF_HOPS are dropped (logged) — the sender's chat still
 * shows the attempt, so the user can see what happened.
 */
export async function deliverHandoffs(opts: {
  fromId: string;
  fromName: string;
  hop: number;
  /** The sender's run that wrote the handoffs: replies thread under it. */
  sourceRunId?: string;
  text: string;
}): Promise<number> {
  const { handoffs } = parseHandoffBlocks(opts.text);
  if (handoffs.length === 0) return 0;
  // A handoff reaches the sender's own workspace (D-87) — the roster the bot
  // was given is that workspace's, so anything else is a name it never saw.
  const from = await prisma.bot.findUnique({
    where: { id: opts.fromId },
    select: { workspaceId: true, teamId: true },
  });
  if (!from) return 0;
  const everyone = await prisma.bot.findMany({
    where: { id: { not: opts.fromId }, workspaceId: from.workspaceId },
    select: { id: true, name: true, teamId: true },
  });
  // Two teams can each have a "Revisor": its own comes first.
  const mate = (b: { teamId: string | null }) => Boolean(from.teamId) && b.teamId === from.teamId;
  const team = [...everyone.filter(mate), ...everyone.filter((b) => !mate(b))];
  const chain = (await chainForBot(opts.fromId)) ?? [];
  let sent = 0;
  for (const h of handoffs) {
    const link = parseBotLink(h.to);
    const target = link ? await linkedChat(link, opts, everyone) : { to: findTeammate(team, h.to), conversationId: null, fromName: opts.fromName };
    const to = target?.to;
    if (!target || !to) {
      if (!link) console.warn(`[bots] ${opts.fromName}: no teammate named "${h.to}"`);
      continue;
    }
    const hop = handoffHop(opts.hop, chain, opts.fromName, to.name);
    if (hop > MAX_HANDOFF_HOPS) {
      console.warn(`[bots] ${opts.fromName}: handoff chain past ${MAX_HANDOFF_HOPS} hops, not delivered to ${to.name}`);
      continue;
    }
    await enqueueBotPrompt(
      to.id,
      renderHandoffPrompt({
        fromId: opts.fromId,
        fromName: target.fromName,
        hop,
        sourceRunId: opts.sourceRunId,
        wantsReply: h.reply,
        message: h.message,
      }),
      { hold: true, conversationId: target.conversationId },
    );
    sent++;
  }
  return sent;
}

/**
 * A handoff addressed with a link (botLink): the chat it names, in the
 * sender's workspace, and the conversation when it names one. A project chat
 * may write to another of its own conversations, never to the one writing.
 */
async function linkedChat(
  link: BotLink,
  from: { fromId: string; fromName: string; sourceRunId?: string },
  workspace: Array<{ id: string; name: string }>,
): Promise<{ to: { id: string; name: string }; conversationId: string | null; fromName: string } | null> {
  const self = link.botId === from.fromId;
  const to = self ? { id: from.fromId, name: from.fromName } : workspace.find((b) => b.id === link.botId);
  if (!to) {
    console.warn(`[bots] ${from.fromName}: the link names no chat of this workspace (${link.botId})`);
    return null;
  }
  if (!link.conversationId) return self ? null : { to, conversationId: null, fromName: from.fromName };
  const conversation = await prisma.botConversation.findFirst({ where: { id: link.conversationId, botId: to.id }, select: { id: true } });
  if (!conversation) {
    console.warn(`[bots] ${from.fromName}: ${to.name} has no conversation ${link.conversationId}`);
    return null;
  }
  if (!self) return { to, conversationId: conversation.id, fromName: from.fromName };
  const source = from.sourceRunId
    ? await prisma.botRun.findUnique({ where: { id: from.sourceRunId }, select: { conversation: { select: { id: true, title: true } } } })
    : null;
  if (source?.conversation?.id === conversation.id) return null;
  // From itself: name the conversation, so the message doesn't read as its own.
  const title = source?.conversation?.title?.trim();
  return { to, conversationId: conversation.id, fromName: title ? `${from.fromName} · ${title}` : from.fromName };
}

// ---- Routines ------------------------------------------------------------------------

/**
 * Fire routines whose time has come: queue their prompt (waking the computer)
 * and schedule the next one. A routine still queued or running from its last
 * firing is skipped, so a slow one never piles up. A firing missed while
 * Nexux was off, or while its bot was deactivated, happens once, at the next tick.
 */
export async function fireDueRoutines(now = new Date()): Promise<number> {
  const due = await prisma.botRoutine.findMany({
    // A deactivated bot's routines wait: the one it missed fires once when it is back.
    where: { enabled: true, nextRunAt: { lte: now }, bot: { disabledAt: null } },
  });
  let fired = 0;
  for (const r of due) {
    const pending = await prisma.botRun.count({
      where: {
        botId: r.botId,
        status: { in: ["queued", "running"] },
        prompt: { startsWith: `[nexux:routine:${r.id}]` },
      },
    });
    await prisma.botRoutine.update({
      where: { id: r.id },
      data: { nextRunAt: nextRoutineRun(r.cron, now), ...(pending ? {} : { lastRunAt: now }) },
    });
    if (pending) continue;
    try {
      await enqueueBotPrompt(r.botId, renderRoutinePrompt({ ...r, label: describeCron(r.cron) }), { hold: true });
      fired++;
    } catch (err) {
      console.error(`[bots] routine "${r.name}" could not start:`, err instanceof Error ? err.message : err);
    }
  }
  return fired;
}

/**
 * Hand over the emails a batch approval scheduled and whose turn has come
 * (spec 43). One approval covers a dozen, and they leave one at a time, so this
 * belongs on the tick and not in the request that approved them: closing the tab
 * must not stop what the user already said yes to, and a process that was down
 * must not catch up in a burst. One a tick per reply does both — the tick is a
 * minute and the pace is never shorter.
 *
 * A send that fails gives the card back, exactly as the card's own Send does:
 * the user sees it pending again rather than a silent retry loop.
 */
export async function fireDueMail(now = new Date()): Promise<number> {
  const waiting = await prisma.botRun.findMany({
    where: { mailState: { contains: '"scheduled"' } },
    select: { id: true, botId: true, mailState: true },
  });
  let sent = 0;
  for (const run of waiting) {
    const state = parseMailState(run.mailState);
    const next = dueScheduled(state, now)[0];
    if (!next) continue;
    const { index, mode, mail } = next;

    const accounts = await googleAccountsFor(run.botId);
    const from = mail.from ? addressOf(mail.from) : accounts.length === 1 ? accounts[0]!.email : "";
    const account = accounts.find((a) => a.email === from);

    // Claim it before it goes anywhere, so a second tick cannot send it twice.
    const claimed = { ...state };
    let queuedId: string | null = null;
    if (account) {
      claimed[index] = { status: "delivered", mode, mail: { ...mail, from: account.email }, at: new Date().toISOString() };
    } else {
      try {
        const queued = await enqueueBotPrompt(run.botId, renderMailPrompt({ sourceRunId: run.id, index, mode, mail }));
        queuedId = queued.id;
        claimed[index] = { status: "sent", runId: queued.id, mode };
      } catch (err) {
        console.error("[bots] a scheduled email could not reach its bot:", err instanceof Error ? err.message : err);
        await giveBackCard(run, state, index);
        continue;
      }
    }
    const ok = await prisma.botRun.updateMany({
      where: { id: run.id, mailState: run.mailState },
      data: { mailState: JSON.stringify(claimed) },
    });
    if (ok.count === 0) {
      // Someone acted on the reply meanwhile: undo what we started, change nothing.
      if (queuedId) await cancelBotRun(run.botId, queuedId).catch(() => {});
      continue;
    }
    if (account) {
      try {
        const out = { ...mail, from: account.email };
        if (mode === "send") await sendMail(account.id, out);
        else await createDraft(account.id, out);
      } catch (err) {
        console.error("[bots] a scheduled email did not go out:", err instanceof Error ? err.message : err);
        await prisma.botRun.updateMany({
          where: { id: run.id, mailState: JSON.stringify(claimed) },
          data: { mailState: run.mailState },
        });
        continue;
      }
    }
    sent++;
  }
  return sent;
}

/**
 * Hand the bot each touch approved in a batch whose turn has come (D-126): one
 * per reply per tick, so they go out at the pace they were given. Held rather
 * than refused when its computer cannot start: what was approved waits in the
 * bot's chat and leaves when it can, instead of coming back to be approved again.
 */
export async function fireDueTouches(now = new Date()): Promise<number> {
  const waiting = await prisma.botRun.findMany({
    where: { touchState: { contains: '"scheduled"' } },
    select: { id: true, botId: true, touchState: true },
  });
  let handed = 0;
  for (const run of waiting) {
    const state = parseTouchState(run.touchState);
    const next = dueTouches(state, now)[0];
    if (!next) continue;
    let queuedId: string;
    try {
      const queued = await enqueueBotPrompt(
        run.botId,
        renderTouchPrompt({ sourceRunId: run.id, index: next.index, touch: next.touch }),
        { hold: true },
      );
      queuedId = queued.id;
    } catch (err) {
      console.error("[bots] a scheduled message could not reach its bot:", err instanceof Error ? err.message : err);
      continue;
    }
    // Only if nobody acted on the reply meanwhile (a discard): else take it back.
    const ok = await prisma.botRun.updateMany({
      where: { id: run.id, touchState: run.touchState },
      data: { touchState: JSON.stringify({ ...state, [next.index]: { status: "sent", runId: queuedId } }) },
    });
    if (ok.count === 0) {
      await cancelBotRun(run.botId, queuedId).catch(() => {});
      continue;
    }
    handed++;
  }
  return handed;
}

/** Put a card back as it was, for the user to retry or discard. */
async function giveBackCard(
  run: { id: string; mailState: string | null },
  state: ReturnType<typeof parseMailState>,
  index: number,
): Promise<void> {
  const back = { ...state };
  delete back[index];
  await prisma.botRun.updateMany({
    where: { id: run.id, mailState: run.mailState },
    data: { mailState: JSON.stringify(back) },
  });
}

// ---- Idle reaping + recovery -------------------------------------------------------

/** Sessions with nothing pending and no prompt for `idleMinutes`. */
export function isIdleExpired(
  session: { lastActivityAt: Date },
  idleMinutes: number,
  pending: number,
  now = Date.now(),
): boolean {
  if (pending > 0) return false;
  return now - session.lastActivityAt.getTime() > Math.max(1, idleMinutes) * 60_000;
}

export async function reapIdleBots(): Promise<number> {
  const sessions = await prisma.botSession.findMany({
    where: { status: "ready" },
    include: {
      bot: { select: { idleMinutes: true } },
      _count: { select: { runs: { where: { status: { in: ["queued", "running"] } } } } },
    },
  });
  let reaped = 0;
  for (const s of sessions) {
    if (isIdleExpired(s, s.bot.idleMinutes, s._count.runs)) {
      await stopBotSession(s.botId);
      reaped++;
    }
  }
  return reaped;
}

/**
 * What a restart does with the computers it finds: a `ready` session whose
 * container is still there is adopted (it keeps its browser, sign-ins and
 * Claude memory); every other active session ends; a sleeping computer is
 * left asleep, and forgotten only when its container is gone; containers
 * nobody adopts or keeps are deleted. A daemon in `silent` did not answer, so
 * nothing is known about its containers: its computers are kept asleep, and the
 * next prompt finds out. Pure, so the decision is testable without Docker.
 */
/** A container is identified by its name *and* its daemon, never by name alone. */
export type BotContainerRef = { name: string; dockerHost: string | null };

const refKey = (c: BotContainerRef) => `${c.dockerHost ?? ""}\u0000${c.name}`;

/**
 * A container name is derived from the bot's id, so the same name can exist on
 * two daemons at once — a bot that ran on an endpoint and was then pointed at
 * this machine leaves one behind. Matching on the name alone would adopt the
 * wrong one, or remove a live computer; both halves of the key are needed
 * (D-85).
 */
export function planRecovery(
  sessions: { id: string; status: string; containerName: string; dockerHost: string | null }[],
  containers: BotContainerRef[],
  silent: ReadonlySet<string | null> = new Set(),
): { adopt: string[]; sleep: string[]; end: string[]; remove: BotContainerRef[]; forget: string[] } {
  const present = new Set(containers.map(refKey));
  const key = (s: { containerName: string; dockerHost: string | null }) =>
    refKey({ name: s.containerName, dockerHost: s.dockerHost });
  const active = sessions.filter((s) => s.status !== ASLEEP);
  const asleep = sessions.filter((s) => s.status === ASLEEP);
  const adopt = active.filter((s) => s.status === "ready" && present.has(key(s)));
  const sleep = active.filter((s) => s.status === "ready" && silent.has(s.dockerHost));
  const sleeping = asleep.filter((s) => present.has(key(s)) || silent.has(s.dockerHost));
  const kept = new Set([...adopt, ...sleeping].map(key));
  return {
    adopt: adopt.map((s) => s.id),
    sleep: sleep.map((s) => s.id),
    end: active.filter((s) => !adopt.includes(s) && !sleep.includes(s)).map((s) => s.id),
    remove: containers.filter((c) => !kept.has(refKey(c))),
    forget: asleep.filter((s) => !sleeping.includes(s)).map((s) => s.id),
  };
}

/**
 * Boot hook. Computers that survived the restart are adopted rather than
 * deleted — deleting them threw away sign-ins the user had just done. Only
 * the runs that were mid-flight are lost (their supervisor was the old
 * process): they are marked failed and their Claude processes killed.
 * Then start the minute tick.
 */
export async function recoverBots(): Promise<void> {
  const sessions = await prisma.botSession.findMany({
    where: { status: { in: [...ACTIVE_SESSION_STATUSES, ASLEEP] } },
    select: { id: true, status: true, containerName: true, dockerHost: true },
  });
  // Computers can be spread across daemons, so every one Nexus knows about is
  // asked: this machine, plus each endpoint. An endpoint that does not answer
  // is skipped rather than fatal — the rest of recovery still has to happen.
  const hosts: (string | null)[] = [
    null,
    ...(await prisma.dockerEndpoint.findMany({ select: { host: true } })).map((e) => e.host),
  ];
  // Only computers this Nexus made: another install on the same Docker (the
  // packaged app next to a dev build) keeps its own in the same label, and
  // deleting them cut that one's bots off mid-task.
  const known = new Set(
    (await prisma.botSession.findMany({ select: { containerName: true } })).map((s) => s.containerName),
  );
  const containers: BotContainerRef[] = [];
  const silent = new Set<string | null>();
  for (const host of hosts) {
    const names = await listBotContainers({ host });
    if (!names) silent.add(host);
    for (const name of names ?? []) {
      if (known.has(name)) containers.push({ name, dockerHost: host });
    }
  }
  const plan = planRecovery(sessions, containers, silent);
  const now = new Date();
  for (const id of plan.adopt) {
    const s = sessions.find((x) => x.id === id)!;
    const target = { host: s.dockerHost };
    if ((await botReadiness(s.containerName, target)) !== "ready") {
      // Still there but not up (the Mac or Docker restarted): keep it asleep;
      // the next prompt wakes it, or replaces it if it will not wake.
      await sleepBotContainer(s.containerName, target);
      await endSession(id, ASLEEP, undefined, { keepQueued: true });
      continue;
    }
    await stopBotClaudeRuns(s.containerName, target);
    // The old process owned the SSH forward, so a remote computer's screen has
    // to be found and forwarded again — and its local port is a new one.
    if (dockerHostKind(s.dockerHost) === "remote") {
      const remotePort = await botScreenPort(s.containerName, target);
      const localPort = remotePort
        ? await botScreenLocalPort({ sessionId: id, dockerHost: s.dockerHost, remotePort })
        : null;
      await prisma.botSession.update({ where: { id }, data: { vncPort: localPort } });
    }
    await prisma.botRun.updateMany({
      where: { sessionId: id, status: "running" },
      data: { status: "error", error: "Nexux restarted while this was running. Ask again.", finishedAt: now },
    });
    // A fresh idle window, and pick up anything still queued.
    await prisma.botSession.update({ where: { id }, data: { lastActivityAt: now } });
    kickBotWorker(id);
  }
  for (const id of plan.sleep) await endSession(id, ASLEEP, undefined, { keepQueued: true });
  for (const id of plan.end) {
    await endSession(id, "stopped", "Nexux restarted — the computer was deleted", { keepQueued: true });
  }
  for (const c of plan.remove) {
    await stopBotContainer(c.name, { host: c.dockerHost });
  }
  if (plan.forget.length) {
    await prisma.botSession.updateMany({ where: { id: { in: plan.forget } }, data: { status: "stopped" } });
  }
  await recoverNexusChats().catch((err) => console.warn("[nexus] recovery failed:", err));
  if (!g.nexuxBotReaper) {
    // One tick a minute: put idle computers to sleep, wake bots whose
    // routines are due ("around 8:00 AM" — at most a minute late).
    g.nexuxBotReaper = setInterval(() => {
      reapIdleBots().catch((err) => console.error("[bots] idle reaper failed:", err));
      deliverHeldRuns().catch((err) => console.error("[bots] held messages failed:", err));
      fireDueRoutines().catch((err) => console.error("[bots] routine tick failed:", err));
      fireDueMail().catch((err) => console.error("[bots] mail tick failed:", err));
      fireDueTouches().catch((err) => console.error("[bots] touch tick failed:", err));
    }, REAPER_INTERVAL_MS);
    g.nexuxBotReaper.unref?.();
  }
}
