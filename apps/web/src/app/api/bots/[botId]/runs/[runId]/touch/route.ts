import { prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { cancelBotRun, enqueueBotPrompt } from "@/lib/bot-manager";
import { paceMs, paceSchedule, spillsToTomorrow } from "@/lib/bot-pace";
import { splitReply } from "@/lib/bot-routines";
import { parseTouchState, renderTouchPrompt, toTouchDraft, type TouchDraft, type TouchState } from "@/lib/bot-touch";
import { channelPaceFor } from "@/services/teams";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string; runId: string }> };

const schema = z.union([
  z.object({
    index: z.number().int().min(0).max(99),
    action: z.enum(["send", "discard"]),
    /** The card as the user left it (edits included). Required to send. */
    touch: z.unknown().optional(),
  }),
  z.object({
    action: z.literal("send"),
    /** These cards, as they were shown, approved in one go (D-126). Two or more: one is the card's own Send. */
    items: z
      .array(z.object({ index: z.number().int().min(0).max(99), touch: z.unknown().optional() }))
      .min(2)
      .max(100),
    /** Work out the plan and write nothing, for the warning the user reads first. */
    preview: z.boolean().optional(),
  }),
]);

/**
 * Act on a touch card in a bot's reply (spec 43). Send queues a run on the same
 * bot carrying the final text — the bot sends it from the channel it is signed
 * into, so Nexus holds no channel credentials.
 *
 * This route IS the approval: the tap is an API call, not chat text the model
 * could write for itself, which is what makes "un sí explícito para cada envío"
 * a gate rather than an instruction. Each card is acted on once; a send that
 * failed or was stopped can be retried or discarded.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { botId, runId } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "index and action are required" }, { status: 400 });
  if ("items" in parsed.data) return approveBatch(botId, runId, parsed.data);
  const { index, action } = parsed.data;

  const run = await prisma.botRun.findFirst({
    where: { id: runId, botId },
    select: { id: true, status: true, result: true, touchState: true, conversationId: true },
  });
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (run.status !== "completed" || index >= splitReply(run.result).touches.length) {
    return NextResponse.json({ error: "No such message in this reply" }, { status: 404 });
  }

  const state = parseTouchState(run.touchState);
  const prior = state[index];
  // A send that failed or was stopped left nothing out: the card is open again, to send or to drop.
  let reopened = false;
  if (prior?.status === "sent") {
    const last = await prisma.botRun.findUnique({ where: { id: prior.runId }, select: { status: true } });
    reopened = !last || last.status === "error" || last.status === "canceled";
  }
  // Approved in a batch and still waiting its turn: it can be taken back, not sent ahead of it.
  const unschedule = prior?.status === "scheduled" && action === "discard";
  if (prior && !reopened && !unschedule) return NextResponse.json({ error: "This message was already handled" }, { status: 409 });

  let next: TouchState;
  let queuedId: string | null = null;
  if (action === "discard") {
    next = { ...state, [index]: { status: "discarded" } };
  } else {
    const touch = toTouchDraft(parsed.data.touch);
    if (!touch) {
      return NextResponse.json({ error: "The message needs a channel, a recipient and something to say" }, { status: 400 });
    }
    try {
      const queued = await enqueueBotPrompt(botId, renderTouchPrompt({ sourceRunId: run.id, index, touch }), {
        conversationId: run.conversationId,
      });
      queuedId = queued.id;
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 409 });
    }
    next = { ...state, [index]: { status: "sent", runId: queuedId } };
  }

  // Only if nobody acted on the reply meanwhile — a double click must not send twice.
  const saved = await prisma.botRun.updateMany({
    where: { id: run.id, touchState: run.touchState },
    data: { touchState: JSON.stringify(next) },
  });
  if (saved.count === 0) {
    if (queuedId) await cancelBotRun(botId, queuedId);
    return NextResponse.json({ error: "This message was already handled" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}

/**
 * Approve the touches of one reply together (D-126): the person read them in
 * one list and said yes once. It is still a gate — the set is closed and was
 * shown, and the call refuses all of it if one card was already handled or is
 * not a sendable message — and never "send whatever this bot prepares".
 *
 * Nothing leaves here. Each touch is written as `scheduled` with its own turn at
 * the channel's pace, and the minute tick hands them to the bot one at a time
 * (fireDueTouches). With `preview` the plan comes back and nothing is written.
 */
async function approveBatch(
  botId: string,
  runId: string,
  data: { items: { index: number; touch?: unknown }[]; preview?: boolean },
) {
  const run = await prisma.botRun.findFirst({
    where: { id: runId, botId },
    select: { id: true, status: true, result: true, touchState: true },
  });
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  const total = run.status === "completed" ? splitReply(run.result).touches.length : 0;

  const state = parseTouchState(run.touchState);
  const seen = new Set<number>();
  const touches: { index: number; touch: TouchDraft }[] = [];
  for (const item of data.items) {
    if (item.index >= total) return NextResponse.json({ error: "No such message in this reply" }, { status: 404 });
    if (seen.has(item.index)) return NextResponse.json({ error: "The same message twice" }, { status: 400 });
    seen.add(item.index);
    if (state[item.index]) return NextResponse.json({ error: "One of these was already handled" }, { status: 409 });
    const touch = toTouchDraft(item.touch);
    if (!touch) {
      return NextResponse.json({ error: "One of these needs a channel, a recipient and something to say" }, { status: 400 });
    }
    touches.push({ index: item.index, touch });
  }

  const pace = await channelPaceFor(botId);
  const when = paceSchedule({ count: touches.length, ...pace });
  const plan = {
    count: touches.length,
    everyMs: paceMs({ count: touches.length, ...pace }),
    firstAt: when[0]!.toISOString(),
    lastAt: when[when.length - 1]!.toISOString(),
    spillsToTomorrow: spillsToTomorrow(when),
    ...(pace.hours ? { hours: pace.hours } : {}),
  };
  if (data.preview) return NextResponse.json({ ok: true, preview: true, ...plan });

  const next: TouchState = { ...state };
  touches.forEach((t, i) => {
    next[t.index] = { status: "scheduled", touch: t.touch, at: when[i]!.toISOString() };
  });
  // Only if nobody acted on the reply meanwhile — a double click must not schedule twice.
  const saved = await prisma.botRun.updateMany({
    where: { id: run.id, touchState: run.touchState },
    data: { touchState: JSON.stringify(next) },
  });
  if (saved.count === 0) return NextResponse.json({ error: "These messages were already handled" }, { status: 409 });
  return NextResponse.json({ ok: true, ...plan });
}
