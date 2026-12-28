// A project chat's conversations (spec 44): finding the one a message goes
// to, where it works on this Mac, and marking it done. The rules that need no
// database or git live in lib/bot-conversations.

import path from "node:path";

import { getConfig } from "@nexux/config";
import { prisma, type BotConversation } from "@nexux/db";

import {
  branchFor,
  byAttention,
  conversationState,
  freePort,
  isFinished,
  renderWorkplaceNote,
  type ConversationState,
} from "@/lib/bot-conversations";
import { ensureWorktree, isGitRepo } from "@/lib/conversation-worktrees";
import { placeOf, projectDefaultPlace, releasePlace } from "@/services/conversation-places";

/** Settled conversations listed under Done: the latest ones, the rest stay in the database. */
const DONE_SHOWN = 20;

export type ConversationSummary = {
  id: string;
  title: string | null;
  groupName: string | null;
  branch: string | null;
  worktree: boolean;
  port: number | null;
  place: string;
  dockerEndpointId: string | null;
  sandboxId: string | null;
  state: ConversationState;
  runs: number;
  /** Its last reply asks you something and nothing has been said since, read or not. */
  asking: boolean;
  settledAt: string | null;
  lastReadAt: string | null;
  lastActivityAt: string;
  createdAt: string;
};

/** Is this bot a project's chat, the only kind with several conversations? */
export async function hasConversations(botId: string): Promise<boolean> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { kind: true, projectId: true } });
  return Boolean(bot && bot.kind === "nexus" && bot.projectId);
}

/** Open ones in attention order, then the latest done ones. */
export async function listConversations(botId: string): Promise<ConversationSummary[]> {
  const byBot = await summariesFor([botId]);
  return byBot.get(botId) ?? [];
}

/** The same for many bots at once (the inbox): three queries, whatever the count. */
export async function summariesFor(botIds: string[]): Promise<Map<string, ConversationSummary[]>> {
  const out = new Map<string, ConversationSummary[]>();
  if (!botIds.length) return out;
  const convs = await prisma.botConversation.findMany({ where: { botId: { in: botIds } }, orderBy: { lastActivityAt: "desc" } });
  if (!convs.length) return out;
  const ids = convs.map((c) => c.id);
  const [counts, active, lasts] = await Promise.all([
    prisma.botRun.groupBy({ by: ["conversationId"], where: { conversationId: { in: ids } }, _count: { _all: true } }),
    prisma.botRun.groupBy({
      by: ["conversationId"],
      where: { conversationId: { in: ids }, status: { in: ["queued", "running"] } },
      _count: { _all: true },
    }),
    // The latest run of each: one row per conversation, newest first.
    prisma.botRun.findMany({
      where: { conversationId: { in: ids } },
      orderBy: { createdAt: "desc" },
      distinct: ["conversationId"],
      select: { conversationId: true, status: true, needsInput: true, createdAt: true, finishedAt: true },
    }),
  ]);
  const count = new Map(counts.map((c) => [c.conversationId, c._count._all]));
  const busy = new Map(active.map((c) => [c.conversationId, c._count._all]));
  const last = new Map(lasts.map((r) => [r.conversationId, r]));
  for (const c of convs) {
    const l = last.get(c.id) ?? null;
    const s = shape(c, {
      runs: count.get(c.id) ?? 0,
      state: conversationState({ active: busy.get(c.id) ?? 0, last: l, lastReadAt: c.lastReadAt }),
      asking: Boolean(l && l.status === "completed" && l.needsInput && !busy.get(c.id)),
    });
    out.set(c.botId, [...(out.get(c.botId) ?? []), s]);
  }
  for (const [botId, list] of out) {
    const open = list.filter((c) => !c.settledAt).sort(byAttention);
    const done = list.filter((c) => c.settledAt).slice(0, DONE_SHOWN);
    out.set(botId, [...open, ...done]);
  }
  return out;
}

function shape(c: BotConversation, o: { runs: number; state: ConversationState; asking: boolean }): ConversationSummary {
  return {
    id: c.id,
    title: c.title,
    groupName: c.groupName,
    branch: c.branch,
    worktree: Boolean(c.worktreePath),
    port: c.port,
    place: c.place,
    dockerEndpointId: c.dockerEndpointId,
    sandboxId: c.sandboxId,
    state: o.state,
    runs: o.runs,
    asking: o.asking,
    settledAt: c.settledAt?.toISOString() ?? null,
    lastReadAt: c.lastReadAt?.toISOString() ?? null,
    lastActivityAt: c.lastActivityAt.toISOString(),
    createdAt: c.createdAt.toISOString(),
  };
}

/** A new one works in the project's default place. */
export async function createConversation(botId: string, data: { title?: string | null; groupName?: string | null } = {}) {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { projectId: true } });
  const place = bot?.projectId ? await projectDefaultPlace(bot.projectId) : null;
  return prisma.botConversation.create({
    data: {
      botId,
      title: data.title?.trim() || null,
      groupName: data.groupName?.trim() || null,
      lastReadAt: new Date(),
      ...(place ? { place: place.kind, dockerEndpointId: place.endpointId } : {}),
    },
  });
}

/**
 * The conversation a message goes to: the one named, or — for a message that
 * names none (a confirmation, a launched sandbox reporting back) — the open
 * one used last. A chat with none gets its first.
 */
export async function resolveConversation(botId: string, conversationId?: string | null): Promise<BotConversation> {
  if (conversationId) {
    const found = await prisma.botConversation.findFirst({ where: { id: conversationId, botId } });
    if (!found) throw new Error("Conversation not found");
    return found;
  }
  const latest = await prisma.botConversation.findFirst({
    where: { botId, settledAt: null },
    orderBy: { lastActivityAt: "desc" },
  });
  return latest ?? createConversation(botId);
}

/**
 * A project chat that just made its project: what it said so far becomes its
 * first conversation, with the memory it had — the same as the migration did
 * for the chats that existed before conversations.
 */
export async function adoptConversation(botId: string, claudeSessionId: string | null): Promise<void> {
  if (await prisma.botConversation.count({ where: { botId } })) return;
  const conv = await prisma.botConversation.create({ data: { botId, claudeSessionId, lastReadAt: new Date() } });
  await prisma.botRun.updateMany({ where: { botId, conversationId: null }, data: { conversationId: conv.id } });
}

// ---- Where it works ---------------------------------------------------------------

export type Workplace = { cwd: string; port: number | null; note: string | null };

/** One decision at a time per chat: two first messages must not both take the checkout. */
const deciding = new Map<string, Promise<unknown>>();
function serially<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = deciding.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  deciding.set(key, next);
  void next.finally(() => {
    if (deciding.get(key) === next) deciding.delete(key);
  });
  return next;
}

export function worktreeDir(botId: string, conversationId: string): string {
  return path.join(getConfig().dataDir, "worktrees", botId, conversationId);
}

/**
 * Where a conversation's commands run. The first open conversation works in
 * the checkout, as the chat always did, on whatever branch it is on — Nexus
 * never switches the user's branch. Any other works in a git worktree of its
 * own, on `nexus/<slug>`, with a port of its own. A folder that is not a git
 * repository has no worktrees: every conversation works there.
 */
export async function conversationWorkplace(conv: BotConversation, checkout: string): Promise<Workplace> {
  if (placeOf(conv).kind !== "host") throw new Error("This conversation works in a sandbox, not on this Mac.");
  return serially(conv.botId, async () => {
    const fresh = (await prisma.botConversation.findUnique({ where: { id: conv.id } })) ?? conv;
    if (fresh.worktreePath) {
      const cwd = await ensureWorktree(fresh, checkout);
      return { cwd, port: fresh.port, note: renderWorkplaceNote({ branch: fresh.branch, worktree: true, port: fresh.port }) };
    }
    if (!(await isGitRepo(checkout)) || !(await checkoutTaken(fresh))) return { cwd: checkout, port: null, note: null };

    const branch = branchFor(fresh.title, fresh.id);
    const others = await prisma.botConversation.findMany({
      where: { botId: fresh.botId, settledAt: null, id: { not: fresh.id } },
      select: { port: true },
    });
    const port = freePort(others.map((o) => o.port));
    const updated = await prisma.botConversation.update({
      where: { id: fresh.id },
      data: { branch, worktreePath: worktreeDir(fresh.botId, fresh.id), port },
    });
    const cwd = await ensureWorktree(updated, checkout);
    return { cwd, port, note: renderWorkplaceNote({ branch, worktree: true, port }) };
  });
}

/** Another open conversation already works in the checkout: one that has said something there. */
async function checkoutTaken(conv: BotConversation): Promise<boolean> {
  const holder = await prisma.botConversation.findFirst({
    where: {
      botId: conv.botId,
      settledAt: null,
      worktreePath: null,
      id: { not: conv.id },
      runs: { some: {} },
    },
    select: { id: true },
  });
  if (!holder) return false;
  // This one already worked there (both did, before conversations existed): it stays.
  const mine = await prisma.botRun.count({
    where: { conversationId: conv.id, status: { in: ["completed", "error", "canceled"] } },
  });
  return mine === 0;
}

// ---- Done, read, delete --------------------------------------------------------------

export async function settleConversation(conv: BotConversation): Promise<{ worktreeKept: boolean }> {
  await prisma.botConversation.update({ where: { id: conv.id }, data: { settledAt: new Date(), lastReadAt: new Date() } });
  // Its Telegram topics say it is done and close (lib/telegram-topics).
  void import("@/lib/telegram-topics").then((m) => m.settleTopics({ k: "conv", id: conv.id })).catch(() => {});
  const released = await releasePlace(conv);
  return { worktreeKept: !released };
}

export async function reopenConversation(id: string): Promise<void> {
  await prisma.botConversation.update({ where: { id }, data: { settledAt: null } });
}

/** ✓✓: every finished one, read or not — never one that is working or asking you something. */
export async function settleFinished(botId: string): Promise<string[]> {
  const list = await listConversations(botId);
  const ids = list.filter((c) => !c.settledAt && isFinished(c.state, c.runs, c.asking)).map((c) => c.id);
  for (const id of ids) {
    const conv = await prisma.botConversation.findUnique({ where: { id } });
    if (conv) await settleConversation(conv);
  }
  return ids;
}

export async function deleteConversationRow(conv: BotConversation): Promise<void> {
  await releasePlace(conv);
  await prisma.botConversation.delete({ where: { id: conv.id } });
}

/**
 * A new message: the conversation is the latest used, and its first message
 * names it. Only the first one the user can see: a chat adopted with its
 * history (the one that created the project, a migrated one) is not renamed
 * by whatever is said next — it read as a second conversation split off the
 * first, named after a button.
 */
export async function touchConversation(conv: BotConversation, title: string | null): Promise<void> {
  // The message being sent is already queued, so one visible run means it is the first.
  const names =
    !conv.title &&
    title &&
    (await prisma.botRun.count({ where: { conversationId: conv.id, NOT: { prompt: { startsWith: "[" } } } })) <= 1;
  await prisma.botConversation.update({
    where: { id: conv.id },
    data: { lastActivityAt: new Date(), settledAt: null, ...(names ? { title } : {}) },
  });
}
