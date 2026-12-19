import { prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isTeamChat } from "@/lib/bot-groups";
import { handoffPrefix } from "@/lib/bot-handoffs";
import { ACTIVE_SESSION_STATUSES, botBootProgress, deleteBotConversation, enqueueBotPrompt } from "@/lib/bot-manager";
import { shapeRoutine, shapeRun, shapeSession, shapeThreadReply, shownSession } from "@/lib/bot-view";
import { teamApprovals } from "@/services/teams";
import { resolveConversation } from "@/services/bot-conversations";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

/**
 * The bot's chat: its latest session (the computer panel) and its last 100
 * prompts, oldest first. Each run carries its sessionId so the UI can mark
 * where a new computer — and a fresh Claude memory — began.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) return NextResponse.json({ error: "Bot not found" }, { status: 404 });
  // A project's chat shows one conversation at a time (spec 44): the one asked
  // for, or the open one used last.
  const asked = req.nextUrl.searchParams.get("conversation");
  const conversation =
    bot.kind === "nexus" && bot.projectId
      ? await resolveConversation(botId, asked).catch(() => null)
      : null;
  if (asked && !conversation) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  const runWhere = conversation ? { botId, conversationId: conversation.id } : { botId };

  const [session, runs, routines, handed, approvals] = await Promise.all([
    Promise.all([
      prisma.botSession.findMany({
        where: { botId, status: { in: [...ACTIVE_SESSION_STATUSES] } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.botSession.findFirst({ where: { botId }, orderBy: { createdAt: "desc" } }),
    ]).then(([up, latest]) => shownSession(latest ? [...up, latest] : up)),
    prisma.botRun.findMany({ where: runWhere, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.botRoutine.findMany({ where: { botId }, orderBy: { createdAt: "asc" } }),
    // Work this bot handed to teammates: their side shows as threads here.
    prisma.botRun.findMany({
      where: { prompt: { startsWith: handoffPrefix(botId) } },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, botId: true, prompt: true, status: true, result: true, error: true, createdAt: true, finishedAt: true },
    }),
    // A team's chat (spec 43): its teammates' cards still waiting for you, to act on here.
    isTeamChat(bot) ? teamApprovals(bot.teamId!, bot.id) : Promise.resolve([]),
  ]);
  return NextResponse.json({
    bot,
    session: shapeSession(session, session ? botBootProgress(session.id) : null),
    runs: runs.reverse().map(shapeRun),
    routines: routines.map(shapeRoutine),
    threads: handed.reverse().flatMap(shapeThreadReply),
    approvals,
    conversationId: conversation?.id ?? null,
  });
}

const promptSchema = z.object({
  prompt: z.string().trim().min(1).max(50_000),
  conversationId: z.string().min(1).nullish(),
});

/** Ask the bot something. Boots its computer first if none is running. */
export async function POST(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const parsed = promptSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "prompt is required" }, { status: 400 });
  }
  const exists = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true } });
  if (!exists) return NextResponse.json({ error: "Bot not found" }, { status: 404 });
  try {
    const run = await enqueueBotPrompt(botId, parsed.data.prompt, { conversationId: parsed.data.conversationId });
    return NextResponse.json(shapeRun(run), { status: 202 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 409 },
    );
  }
}

/**
 * Delete the conversation: every message and the files the bot handed over in
 * them (spec 37). The bot forgets with it. Its routines, its sign-ins and the
 * shared workspace stay — they are not part of the chat.
 */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const exists = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true } });
  if (!exists) return NextResponse.json({ error: "Bot not found" }, { status: 404 });
  const deleted = await deleteBotConversation(botId);
  return NextResponse.json({ ok: true, deleted });
}
