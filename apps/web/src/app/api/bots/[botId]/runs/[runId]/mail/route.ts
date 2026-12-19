import { prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { cancelBotRun, enqueueBotPrompt } from "@/lib/bot-manager";
import { parseMailState, renderMailPrompt, toMailDraft, validAddresses, type MailDraft, type MailState } from "@/lib/bot-mail";
import { paceMs, paceSchedule, spillsToTomorrow } from "@/lib/bot-pace";
import { splitReply } from "@/lib/bot-routines";
import { addressOf } from "@/lib/gmail";
import { createDraft, GmailError, googleAccountsFor, sendMail } from "@/services/google";
import { channelPaceFor } from "@/services/teams";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string; runId: string }> };

const schema = z.union([
  z.object({
    index: z.number().int().min(0).max(99),
    action: z.enum(["send", "draft", "discard"]),
    /** The card as the user left it (edits included). Required to send or save. */
    mail: z.unknown().optional(),
  }),
  z.object({
    action: z.enum(["send", "draft"]),
    /** These cards, as they were shown, approved in one go (spec 43). Two or more: one is the card's own Send. */
    items: z
      .array(z.object({ index: z.number().int().min(0).max(99), mail: z.unknown().optional() }))
      .min(2)
      // As many as a reply can hold: what caps a day's sending is the quota, not a number chosen here.
      .max(100),
    /** Work out the plan and write nothing, for the warning the user reads first. */
    preview: z.boolean().optional(),
  }),
]);

/**
 * Act on an email card in a bot's reply. When the From address is a Gmail
 * account connected for this bot (spec 34), Nexus sends or saves it itself,
 * now. Otherwise send / draft queue a run on the same bot carrying the final
 * text — the bot does it from Gmail in its browser. Each card is acted on
 * once; a send that failed or was stopped can be retried or discarded.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { botId, runId } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "index and action are required" }, { status: 400 });
  if ("items" in parsed.data) return approveBatch(botId, runId, parsed.data);
  const { index, action } = parsed.data;

  const run = await prisma.botRun.findFirst({
    where: { id: runId, botId },
    select: { id: true, status: true, result: true, mailState: true, conversationId: true },
  });
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (run.status !== "completed" || index >= splitReply(run.result).mails.length) {
    return NextResponse.json({ error: "No such email in this reply" }, { status: 404 });
  }
  const state = parseMailState(run.mailState);
  const prior = state[index];
  // Once per card — unless its send failed or was stopped: then it is open again, to send or to drop.
  let reopened = false;
  if (prior?.status === "sent") {
    const last = await prisma.botRun.findUnique({ where: { id: prior.runId }, select: { status: true } });
    reopened = !last || last.status === "error" || last.status === "canceled";
  }
  // Approved in a batch and still waiting its turn: it can be taken back, not sent ahead of it.
  const unschedule = prior?.status === "scheduled" && action === "discard";
  if (prior && !reopened && !unschedule) return NextResponse.json({ error: "This email was already handled" }, { status: 409 });

  let next: MailState;
  let queuedId: string | null = null;
  if (action === "discard") {
    next = { ...state, [index]: { status: "discarded" } };
  } else {
    const mail = toMailDraft(parsed.data.mail);
    if (!mail || !validAddresses(mail.to, { required: true }) || !validAddresses(mail.cc) || !validAddresses(mail.bcc)) {
      return NextResponse.json({ error: "The email needs a valid To address and a subject or body" }, { status: 400 });
    }
    const accounts = await googleAccountsFor(botId);
    const from = mail.from ? addressOf(mail.from) : accounts.length === 1 ? accounts[0]!.email : "";
    const account = accounts.find((a) => a.email === from);
    if (account) {
      // Claim the card first, so a double click cannot send it twice.
      const sent = { ...mail, from: account.email };
      next = { ...state, [index]: { status: "delivered", mode: action, mail: sent, at: new Date().toISOString() } };
      const claimed = await prisma.botRun.updateMany({
        where: { id: run.id, mailState: run.mailState },
        data: { mailState: JSON.stringify(next) },
      });
      if (claimed.count === 0) return NextResponse.json({ error: "This email was already handled" }, { status: 409 });
      try {
        const out = { ...sent, from: account.email };
        if (action === "send") await sendMail(account.id, out);
        else await createDraft(account.id, out);
      } catch (err) {
        // Give the card back so it can be retried.
        await prisma.botRun.updateMany({
          where: { id: run.id, mailState: JSON.stringify(next) },
          data: { mailState: run.mailState },
        });
        const status = err instanceof GmailError ? err.status : 502;
        return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: status >= 500 ? 502 : status });
      }
      return NextResponse.json({ ok: true, delivered: true });
    }
    try {
      const queued = await enqueueBotPrompt(botId, renderMailPrompt({ sourceRunId: run.id, index, mode: action, mail }), {
        conversationId: run.conversationId,
      });
      queuedId = queued.id;
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 409 });
    }
    next = { ...state, [index]: { status: "sent", runId: queuedId, mode: action } };
  }

  // Only if nobody acted on the reply meanwhile — a double click must not send twice.
  const saved = await prisma.botRun.updateMany({
    where: { id: run.id, mailState: run.mailState },
    data: { mailState: JSON.stringify(next) },
  });
  if (saved.count === 0) {
    if (queuedId) await cancelBotRun(botId, queuedId);
    return NextResponse.json({ error: "This email was already handled" }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}


/**
 * Approve a batch: the user read these cards in one list and said yes once
 * (spec 43). What that buys is the scroll, not the guarantee — the batch is
 * closed and was shown, so it is still a gate; what it never becomes is "send
 * whatever this bot prepares".
 *
 * Nothing leaves here. Each card is written as `scheduled` with its own turn,
 * and the minute tick hands them over one at a time: a dozen emails landing in
 * a dozen seconds is what a mailbox reads as a blast. With `preview` the plan
 * comes back and nothing is written, so the warning the user approves carries
 * the real numbers.
 */
async function approveBatch(
  botId: string,
  runId: string,
  data: { action: "send" | "draft"; items: { index: number; mail?: unknown }[]; preview?: boolean },
) {
  const run = await prisma.botRun.findFirst({
    where: { id: runId, botId },
    select: { id: true, status: true, result: true, mailState: true },
  });
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  const total = run.status === "completed" ? splitReply(run.result).mails.length : 0;

  const state = parseMailState(run.mailState);
  const seen = new Set<number>();
  const drafts: { index: number; mail: MailDraft }[] = [];
  for (const item of data.items) {
    if (item.index >= total) return NextResponse.json({ error: "No such email in this reply" }, { status: 404 });
    if (seen.has(item.index)) return NextResponse.json({ error: "The same email twice" }, { status: 400 });
    seen.add(item.index);
    if (state[item.index]) return NextResponse.json({ error: "One of these was already handled" }, { status: 409 });
    const mail = toMailDraft(item.mail);
    if (!mail || !validAddresses(mail.to, { required: true }) || !validAddresses(mail.cc) || !validAddresses(mail.bcc)) {
      return NextResponse.json({ error: "One of these needs a valid To address and a subject or body" }, { status: 400 });
    }
    drafts.push({ index: item.index, mail });
  }

  const pace = await channelPaceFor(botId);
  const when = paceSchedule({ count: drafts.length, ...pace });
  const plan = {
    count: drafts.length,
    everyMs: paceMs({ count: drafts.length, ...pace }),
    firstAt: when[0]!.toISOString(),
    lastAt: when[when.length - 1]!.toISOString(),
    spillsToTomorrow: spillsToTomorrow(when),
    ...(pace.hours ? { hours: pace.hours } : {}),
  };
  if (data.preview) return NextResponse.json({ ok: true, preview: true, ...plan });

  const next: MailState = { ...state };
  drafts.forEach((d, i) => {
    next[d.index] = { status: "scheduled", mode: data.action, mail: d.mail, at: when[i]!.toISOString() };
  });
  // Only if nobody acted on the reply meanwhile — a double click must not schedule twice.
  const saved = await prisma.botRun.updateMany({
    where: { id: run.id, mailState: run.mailState },
    data: { mailState: JSON.stringify(next) },
  });
  if (saved.count === 0) return NextResponse.json({ error: "These emails were already handled" }, { status: 409 });
  return NextResponse.json({ ok: true, ...plan });
}
