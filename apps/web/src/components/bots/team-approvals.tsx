"use client";

// A team's chat (spec 43) shows its teammates' cards that still wait for you —
// the WhatsApp touches and emails they prepared — so approving does not mean
// going to each bot's chat. Each card is the teammate's own and acts through
// the teammate's own routes: the tap is the same gate, only reached from here.

import { BotAvatar } from "@/components/bots/bot-avatar";
import { MailBatch } from "@/components/bots/bot-mail-batch";
import { MailCard } from "@/components/bots/bot-mail-card";
import { TouchBatch } from "@/components/bots/bot-touch-batch";
import { TouchCard } from "@/components/bots/bot-touch-card";
import { useT } from "@/i18n/provider";
import { parseMailState } from "@/lib/bot-mail";
import { splitReply } from "@/lib/bot-routines";
import { parseTouchState } from "@/lib/bot-touch";
import type { BotApproval, BotRun } from "@/services/bots";

export function TeamApprovals({
  approvals,
  onOpenBot,
  onChange,
}: {
  approvals: BotApproval[];
  onOpenBot: (id: string) => void;
  onChange: () => void;
}) {
  const t = useT("teams");
  if (approvals.length === 0) return null;
  return (
    <section className="mt-4 space-y-4 rounded-2xl border border-border bg-muted/20 px-4 py-3.5">
      <p className="text-[12.5px] font-semibold">{t("approvalsTitle")}</p>
      {approvals.map((a) => (
        <Approval
          key={a.run.id}
          approval={a}
          onOpenBot={onOpenBot}
          onChange={onChange}
        />
      ))}
    </section>
  );
}

function Approval({
  approval: { bot, run, sendRuns },
  onOpenBot,
  onChange,
}: {
  approval: BotApproval;
  onOpenBot: (id: string) => void;
  onChange: () => void;
}) {
  const t = useT("teams");
  const reply = splitReply(run.result);
  const byId = new Map<string, BotRun>(sendRuns.map((r) => [r.id, r]));
  const touchState = parseTouchState(run.touchState);
  const mailState = parseMailState(run.mailState);
  const sendRun = (s: { status: string; runId?: string } | undefined) =>
    s?.status === "sent" && s.runId ? byId.get(s.runId) : undefined;
  // Only what is still open: a card discarded or already out says nothing here.
  const touches = reply.touches
    .map((draft, i) => ({ draft, i, state: touchState[i] }))
    .filter(
      ({ state }) =>
        !state ||
        state.status === "scheduled" ||
        (state.status === "sent" && sendRun(state)?.status !== "completed"),
    );
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <BotAvatar shape={bot.shape} color={bot.color} size={22} />
        <span className="text-[12.5px] font-semibold">{bot.name}</span>
        <span className="text-[11px] text-muted-foreground">
          {new Date(run.finishedAt ?? run.createdAt).toLocaleString(t.locale, {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => onOpenBot(bot.id)}
          className="text-[11px] text-muted-foreground hover:text-foreground"
        >
          {t("approvalsOpenChat", { name: bot.name })}
        </button>
      </div>
      {touches.length > 1 ? (
        <TouchBatch
          botId={bot.id}
          runId={run.id}
          drafts={reply.touches}
          state={touchState}
          sendRunFor={(i) => sendRun(touchState[i])}
          onChange={onChange}
          only={touches.map(({ i }) => i)}
        />
      ) : (
        touches.map(({ draft, i, state }) => (
          <TouchCard
            key={`t${i}`}
            botId={bot.id}
            runId={run.id}
            index={i}
            draft={draft}
            state={state}
            sendRun={sendRun(state)}
            onChange={onChange}
          />
        ))
      )}
      {reply.mails.length > 1 ? (
        <MailBatch
          botId={bot.id}
          runId={run.id}
          drafts={reply.mails}
          state={mailState}
          sendRunFor={(i) => sendRun(mailState[i])}
          onChange={onChange}
        />
      ) : (
        reply.mails.map((m, i) => (
          <MailCard
            key={`m${i}`}
            botId={bot.id}
            runId={run.id}
            index={i}
            draft={m}
            state={mailState[i]}
            sendRun={sendRun(mailState[i])}
            onChange={onChange}
          />
        ))
      )}
    </div>
  );
}
