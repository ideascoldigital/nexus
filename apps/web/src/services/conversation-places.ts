// Where a project conversation works (spec 44 phase 2): the places this
// install offers, a project's default, a conversation's own sandbox, and
// moving it. The rules that need no database live in lib/conversation-places.

import { prisma, type BotConversation, type Sandbox } from "@nexux/db";

import { sandboxReachable } from "@/lib/agent-core";
import { NOTICE_TAG } from "@/lib/nexus-cards";
import { releaseWorktree, worktreeUnshared } from "@/lib/conversation-worktrees";
import {
  hasScreen,
  isPlaceKind,
  movedNotice,
  placeLabel,
  placeOptions,
  providerFor,
  samePlace,
  usesSandbox,
  type Place,
  type PlaceOption,
} from "@/lib/conversation-places";
import { getBrowserSession, startBrowserSession } from "@/lib/browser-session";
import { listEndpoints } from "@/lib/docker-endpoints";
import { getSandboxReadiness, launchSandbox, requestDestroy, resumeSandbox } from "@/lib/sandbox-manager";

const LIVE = new Set(["pending", "provisioning", "running", "paused"]);
const POLL_MS = 5_000;
const READY_WITHIN_MS = 60 * 60_000;

export async function availablePlaces(): Promise<{ options: PlaceOption[]; endpoints: Array<{ id: string; name: string }> }> {
  const [readiness, endpoints] = await Promise.all([getSandboxReadiness(), listEndpoints()]);
  return {
    options: placeOptions({
      dockerHere: readiness.dockerInstalled,
      endpoints: endpoints.map((e) => ({ id: e.id, name: e.name, lastError: e.lastError })),
      civo: readiness.hasCivoToken,
      aws: readiness.hasAwsCredentials,
      terraform: readiness.terraformInstalled,
    }),
    endpoints: endpoints.map((e) => ({ id: e.id, name: e.name })),
  };
}

export function placeOf(c: { place: string; dockerEndpointId: string | null }): Place {
  return { kind: isPlaceKind(c.place) ? c.place : "host", endpointId: c.place === "sandbox" ? c.dockerEndpointId : null };
}

export async function projectDefaultPlace(projectId: string): Promise<Place> {
  const p = await prisma.project.findUnique({
    where: { id: projectId },
    select: { conversationPlace: true, conversationEndpointId: true },
  });
  return p ? placeOf({ place: p.conversationPlace, dockerEndpointId: p.conversationEndpointId }) : { kind: "host", endpointId: null };
}

/** A place that cannot be used: an unknown machine, or a move that would lose work. */
export class PlaceRefused extends Error {}

async function checkEndpoint(place: Place): Promise<void> {
  if (place.kind !== "sandbox" || !place.endpointId) return;
  if (!(await prisma.dockerEndpoint.count({ where: { id: place.endpointId } }))) throw new PlaceRefused("That machine is not a Docker endpoint of this Nexus.");
}

export async function setProjectDefaultPlace(projectId: string, place: Place): Promise<void> {
  await checkEndpoint(place);
  await prisma.project.update({
    where: { id: projectId },
    data: { conversationPlace: place.kind, conversationEndpointId: place.kind === "sandbox" ? place.endpointId : null },
  });
}

/** A line in the conversation, from Nexus rather than from the bot. */
export async function postConversationNotice(conv: { id: string; botId: string }, text: string): Promise<void> {
  const session = await prisma.botSession.findFirst({ where: { botId: conv.botId, containerName: "nexus-host" }, select: { id: true } });
  if (!session) return;
  const now = new Date();
  await prisma.botRun.create({
    data: {
      botId: conv.botId,
      sessionId: session.id,
      conversationId: conv.id,
      prompt: NOTICE_TAG,
      status: "completed",
      result: text,
      startedAt: now,
      finishedAt: now,
    },
  });
}

// ---- Its sandbox --------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The conversation's own sandbox, up and reachable: the one it has, resumed
 * when paused, or a new dedicated one in its place. Waits while it boots,
 * saying so through `onStatus`. Throws with what went wrong.
 */
export async function ensureConversationSandbox(
  conv: BotConversation,
  projectId: string,
  o: { signal?: AbortSignal; onStatus?: (text: string) => void } = {},
): Promise<Sandbox> {
  const { signal, onStatus } = o;
  const place = placeOf(conv);
  const provider = providerFor(place.kind);
  if (!provider) throw new Error("This conversation works on this Mac, not in a sandbox.");

  let sandbox: Sandbox | null = conv.sandboxId ? await prisma.sandbox.findUnique({ where: { id: conv.sandboxId } }) : null;
  if (sandbox && !LIVE.has(sandbox.status)) sandbox = null;
  if (sandbox?.status === "paused") sandbox = await resumeSandbox(sandbox.id);

  if (!sandbox) {
    // A repository with no clone URL is bind-mounted from the user's own folder:
    // switching to the conversation's branch there would switch theirs.
    const mounted = await prisma.repository.findMany({
      where: { projectId, repoUrl: null, localPath: { not: null } },
      select: { name: true },
    });
    if (mounted.length) {
      throw new Error(
        `${mounted.map((r) => r.name).join(", ")} has no clone URL, so a sandbox would work in your own folder. Give it a Git URL, or move this conversation to This Mac.`,
      );
    }
    const { endpoints } = await availablePlaces();
    const where =
      place.kind === "computer" ? "this Mac, with a screen" : place.kind === "sandbox" && !place.endpointId ? "this Mac" : placeLabel(place, endpoints);
    onStatus?.(`⏳ Bringing up its sandbox on **${where}**. The first time takes a few minutes.`);
    const launched = await launchSandbox(projectId, provider, undefined, provider === "local" ? place.endpointId : undefined, {
      browserSession: hasScreen(place.kind),
    });
    // Its own: chat-style prompts, no PR pipeline, never destroyed behind its back.
    // The conversation already tells the user how it went, so no Telegram or Slack too.
    sandbox = await prisma.sandbox.update({
      where: { id: launched.id },
      data: { dedicated: true, muteTelegram: true, muteSlack: true },
    });
    await prisma.botConversation.update({ where: { id: conv.id }, data: { sandboxId: sandbox.id } });
  }

  const ready = await waitUntilReachable(sandbox, signal);
  if (hasScreen(place.kind)) await ensureScreen(projectId, ready.id, onStatus);
  return ready;
}

/** Its Chromium up on the screen, so Claude drives what the user watches. Best effort: Claude is told if it is not. */
async function ensureScreen(projectId: string, sandboxId: string, onStatus?: (text: string) => void): Promise<void> {
  const current = await getBrowserSession(projectId, sandboxId).catch(() => null);
  if (current?.status === "running") return;
  onStatus?.("⏳ Turning on its screen…");
  await startBrowserSession(projectId, sandboxId).catch((err: unknown) =>
    console.warn("[conversations] could not start its screen:", err instanceof Error ? err.message : err),
  );
}

async function waitUntilReachable(first: Sandbox, signal?: AbortSignal): Promise<Sandbox> {
  let sandbox = first;
  const started = Date.now();
  while (!sandboxReachable(sandbox)) {
    if (signal?.aborted) throw new Error("Stopped before its sandbox was ready.");
    if (sandbox.status === "error") throw new Error(`Its sandbox failed to start: ${sandbox.error ?? "no error was recorded"}`);
    if (!LIVE.has(sandbox.status)) throw new Error(`Its sandbox is ${sandbox.status}.`);
    if (Date.now() - started > READY_WITHIN_MS) throw new Error("Its sandbox is still not ready after an hour.");
    await sleep(POLL_MS);
    const next: Sandbox | null = await prisma.sandbox.findUnique({ where: { id: sandbox.id } });
    if (!next) throw new Error("Its sandbox is gone.");
    sandbox = next;
  }
  return sandbox;
}

/** Destroy its sandbox, if it has one up. Its branch is what survives. */
export async function releaseConversationSandbox(conv: Pick<BotConversation, "id" | "sandboxId">): Promise<void> {
  if (!conv.sandboxId) return;
  const sandbox = await prisma.sandbox.findUnique({ where: { id: conv.sandboxId }, select: { id: true, status: true } });
  if (sandbox && LIVE.has(sandbox.status)) {
    await requestDestroy(sandbox.id).catch((err: unknown) =>
      console.warn("[conversations] could not destroy its sandbox:", err instanceof Error ? err.message : err),
    );
  }
  await prisma.botConversation.update({ where: { id: conv.id }, data: { sandboxId: null } });
}

/** What Done or delete gives back: its worktree when clean, its sandbox. True when nothing was left behind. */
export async function releasePlace(conv: BotConversation): Promise<boolean> {
  await releaseConversationSandbox(conv);
  return releaseWorktree(conv);
}

// ---- Moving -------------------------------------------------------------------------


/**
 * Move a conversation to another place. It keeps what was said: the next
 * message starts a new session there, with a recap. Refused while it is
 * working, and when leaving this Mac would leave work behind that the new
 * place cannot reach.
 */
export async function moveConversation(conv: BotConversation, to: Place): Promise<{ from: string; to: string } | null> {
  const from = placeOf(conv);
  if (samePlace(from, to)) return null;
  await checkEndpoint(to);
  const busy = await prisma.botRun.count({ where: { conversationId: conv.id, status: { in: ["queued", "running"] } } });
  if (busy) throw new PlaceRefused("It moves when it finishes: it is working right now.");
  // Its worktree is on this Mac; a sandbox clones from the remote and would not see it.
  const left = from.kind === "host" && conv.worktreePath ? await worktreeUnshared(conv.worktreePath, conv.branch) : null;
  if (left) {
    throw new PlaceRefused(
      left === "uncommitted"
        ? `It has uncommitted changes in ${conv.worktreePath}. Ask it to commit and push them first.`
        : `Its branch ${conv.branch} has commits that are not pushed. Ask it to push them first.`,
    );
  }

  const { endpoints } = await availablePlaces();
  const labels = { from: placeLabel(from, endpoints), to: placeLabel(to, endpoints) };
  if (usesSandbox(from.kind)) await releaseConversationSandbox(conv);
  else await releaseWorktree(conv);
  await prisma.botConversation.update({
    where: { id: conv.id },
    data: {
      place: to.kind,
      dockerEndpointId: to.kind === "sandbox" ? to.endpointId : null,
      // A new session where it lands; the recap carries what was said.
      claudeSessionId: null,
      worktreePath: null,
      port: null,
    },
  });
  // An empty conversation has nothing to carry: choosing its place is not news.
  if (await prisma.botRun.count({ where: { conversationId: conv.id } })) {
    await postConversationNotice(conv, movedNotice(labels.from, labels.to));
  }
  return labels;
}
