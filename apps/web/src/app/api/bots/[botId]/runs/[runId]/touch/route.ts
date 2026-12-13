import { prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { cancelBotRun, enqueueBotPrompt } from "@/lib/bot-manager";
import { splitReply } from "@/lib/bot-routines";
import { parseTouchState, renderTouchPrompt, toTouchDraft, type TouchState } from "@/lib/bot-touch";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string; runId: string }> };

const schema = z.object({
  index: z.number().int().min(0).max(99),
  action: z.enum(["send", "discard"]),
  /** The card as the user left it (edits included). Required to send. */
  touch: z.unknown().optional(),
});

/**
 * Act on a touch card in a bot's reply (spec 43). Send queues a run on the same
 * bot carrying the final text — the bot sends it from the channel it is signed
 * into, so Nexus holds no channel credentials.
 *
 * This route IS the approval: the tap is an API call, not chat text the model
 * could write for itself, which is what makes "un sí explícito para cada envío"
 * a gate rather than an instruction. Each card is acted on once; a send that
 * failed or was stopped can be retried.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { botId, runId } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "index and action are required" }, { status: 400 });
  const { index, action } = parsed.data;

  const run = await prisma.botRun.findFirst({
    where: { id: runId, botId },
    select: { id: true, status: true, result: true, touchState: true },
  });
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (run.status !== "completed" || index >= splitReply(run.result).touches.length) {
    return NextResponse.json({ error: "No such message in this reply" }, { status: 404 });
  }

  const state = parseTouchState(run.touchState);
  const prior = state[index];
  let retry = false;
  if (prior?.status === "sent" && action !== "discard") {
    const last = await prisma.botRun.findUnique({ where: { id: prior.runId }, select: { status: true } });
    retry = !last || last.status === "error" || last.status === "canceled";
  }
  if (prior && !retry) return NextResponse.json({ error: "This message was already handled" }, { status: 409 });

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
      const queued = await enqueueBotPrompt(botId, renderTouchPrompt({ sourceRunId: run.id, index, touch }));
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
