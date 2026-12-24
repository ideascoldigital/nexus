"use client";

// Several touches in one reply (spec 43, D-126): the email batch, for WhatsApp
// and the other channels. Eleven full cards is eleven taps, and a design that
// asks for eleven taps gets them without reading — the opposite of what
// approving each message is for. So they come as one list read at a glance, a
// row opens in place to edit, and one approval covers the set.
//
// It stays a gate: the set is closed and was shown, never "send whatever this
// bot prepares". And approving is not sending: each one gets its turn at the
// channel's pace (bot-pace.ts) and the bot sends them one at a time.

import { useMutation } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  MessageSquare,
  X,
} from "lucide-react";
import { useState } from "react";

import { TouchCard } from "@/components/bots/bot-touch-card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { channelById } from "@/lib/bot-channels";
import type { TouchDraft, TouchState } from "@/lib/bot-touch";
import {
  actOnBotTouch,
  approveBotTouchBatch,
  type BotRun,
  type MailBatchPlan,
} from "@/services/bots";

type Props = {
  botId: string;
  runId: string;
  drafts: TouchDraft[];
  state: TouchState;
  sendRunFor: (index: number) => BotRun | undefined;
  onChange: () => void;
  /** Only these rows (the team's chat leaves out what is done); all of them by default. */
  only?: number[];
};

const clock = (iso: string, locale: string) =>
  new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

const midnight = (d: Date) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** When one leaves, said as a person would: approved after hours, "now" would be a lie. */
const when = (t: Translator<"teams">, iso: string, now = new Date()) => {
  const at = new Date(iso);
  if (at.getTime() - now.getTime() < 60_000) return t("batchWhenNow");
  const days = Math.round((midnight(at) - midnight(now)) / 86_400_000);
  const time = clock(iso, t.locale);
  if (days <= 0) return t("batchWhenToday", { time });
  if (days === 1) return t("batchWhenTomorrow", { time });
  const date = at.toLocaleDateString(t.locale, { month: "short", day: "numeric" });
  return t("batchWhenOn", { date, time });
};

const every = (t: Translator<"teams">, ms: number) => {
  const mins = Math.round(ms / 60_000);
  return mins >= 60
    ? t("batchEveryHours", { hours: Math.round(mins / 6) / 10 })
    : t("batchEveryMinutes", { count: mins });
};

export function TouchBatch({
  botId,
  runId,
  drafts,
  state,
  sendRunFor,
  onChange,
  only,
}: Props) {
  const { toast } = useToast();
  const t = useT("teams");
  const tc = useT("common");
  const [open, setOpen] = useState<number | null>(null);
  const [edits, setEdits] = useState<Record<number, TouchDraft>>({});
  const [plan, setPlan] = useState<MailBatchPlan | null>(null);

  const rows = only ?? drafts.map((_, i) => i);
  const touchAt = (i: number) => edits[i] ?? drafts[i]!;
  const pending = rows.filter((i) => !state[i]);
  const items = () => pending.map((i) => ({ index: i, touch: touchAt(i) }));
  const failed = (err: unknown) =>
    toast({
      title: t("batchFailed"),
      description: err instanceof Error ? err.message : undefined,
      variant: "destructive",
    });

  const ask = useMutation({
    mutationFn: () =>
      approveBotTouchBatch(botId, runId, { items: items(), preview: true }),
    onSuccess: setPlan,
    onError: failed,
  });
  const approve = useMutation({
    mutationFn: () => approveBotTouchBatch(botId, runId, { items: items() }),
    onSuccess: () => {
      setPlan(null);
      onChange();
    },
    onError: failed,
  });
  const discard = useMutation({
    mutationFn: (index: number) =>
      actOnBotTouch(botId, runId, { index, action: "discard" }),
    onSuccess: onChange,
    onError: failed,
  });

  const busy = ask.isPending || approve.isPending;
  const channel = channelById(drafts[0]?.channel ?? "");

  return (
    <div className="w-full max-w-[560px] rounded-2xl bg-card px-4 pt-3.5 pb-3">
      <div className="flex items-center gap-2 pb-2.5 text-[12px] text-muted-foreground">
        <MessageSquare className="h-3.5 w-3.5" />
        {t("batchMessages", { count: rows.length })}
        {channel ? ` · ${channel.label}` : ""}
        {pending.length > 0 && pending.length < rows.length && (
          <span>· {t("batchLeftToApprove", { count: pending.length })}</span>
        )}
      </div>

      <div className="divide-y divide-border/70">
        {rows.map((i) => {
          const isOpen = open === i;
          const st = state[i];
          const touch = touchAt(i);
          const canDiscard = !st || st.status === "scheduled";
          return (
            <div key={i}>
              <div className="flex items-center gap-2 py-2">
                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? null : i)}
                  aria-expanded={isOpen}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">
                      {touch.prospect || touch.to}
                      {touch.touch ? (
                        <span className="text-muted-foreground">
                          {" "}
                          · {t("batchTouchNumber", { n: touch.touch })}
                        </span>
                      ) : null}
                    </span>
                    {!isOpen && (
                      <span className="block truncate text-[12px] text-muted-foreground">
                        {firstLine(touch.text)}
                      </span>
                    )}
                  </span>
                </button>
                <RowState state={st} run={sendRunFor(i)} />
                {canDiscard && (
                  <button
                    type="button"
                    disabled={discard.isPending || busy}
                    onClick={() => discard.mutate(i)}
                    aria-label={t("batchDiscardFor", { to: touch.prospect || touch.to })}
                    title={tc("discard")}
                    className="shrink-0 p-1 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {isOpen && (
                <div className="pb-3">
                  <TouchCard
                    botId={botId}
                    runId={runId}
                    index={i}
                    draft={drafts[i]!}
                    state={st}
                    sendRun={sendRunFor(i)}
                    onChange={onChange}
                    value={touch}
                    onEdit={(next) => setEdits({ ...edits, [i]: next })}
                    // One left: its own Send. Several: the list approves them together.
                    hideActions={!st && pending.length > 1}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {pending.length > 1 && (
        <div className="flex items-center gap-3 border-t border-border/70 pt-3">
          <p className="mr-auto text-[11.5px] leading-snug text-muted-foreground">
            {t("batchOneAtATime")}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => ask.mutate()}
            className="flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t("batchApprove", { count: pending.length })}
          </button>
        </div>
      )}

      <Dialog open={plan !== null} onOpenChange={(v) => !v && setPlan(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("batchConfirmTitle", { count: plan?.count ?? 0 })}</DialogTitle>
          </DialogHeader>
          {plan && (
            <div className="space-y-3 text-[13px] leading-relaxed text-muted-foreground">
              <p className="text-foreground">
                {t(plan.hours ? "batchPlanWithHours" : "batchPlan", {
                  every: every(t, plan.everyMs),
                  first: when(t, plan.firstAt),
                  last: when(t, plan.lastAt),
                  hours: plan.hours ?? "",
                })}
              </p>
              <div className="flex gap-2.5 rounded-xl bg-muted/50 p-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1.5">
                  <p>{t("batchRiskIntro")}</p>
                  <ul className="list-disc space-y-1 pl-4">
                    {(["batchRiskReports", "batchRiskAlike", "batchRiskPace"] as const).map((k) => (
                      <li key={k}>{t.rich(k, undefined, { b: (c) => <span className="text-foreground">{c}</span> })}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={() => setPlan(null)}
              className="text-[13px] text-muted-foreground transition-colors hover:text-foreground"
            >
              {tc("cancel")}
            </button>
            <button
              type="button"
              disabled={approve.isPending}
              onClick={() => approve.mutate()}
              className="flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50"
            >
              {approve.isPending && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              {t("batchSendThem")}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RowState({
  state,
  run,
}: {
  state: TouchState[string] | undefined;
  run: BotRun | undefined;
}) {
  const t = useT("teams");
  if (!state) return null;
  const label = (icon: React.ReactNode, text: string) => (
    <span className="flex shrink-0 items-center gap-1 text-[11.5px] text-muted-foreground">
      {icon}
      {text}
    </span>
  );
  if (state.status === "discarded") return label(null, t("touchDiscarded"));
  if (state.status === "scheduled")
    return label(<Clock className="h-3 w-3" />, clock(state.at, t.locale));
  if (state.status === "delivered")
    return label(<Check className="h-3 w-3" />, t("touchSent"));
  if (run?.status === "error" || run?.status === "canceled")
    return label(<X className="h-3 w-3" />, t("touchNotSent"));
  const done = run?.status === "completed";
  return label(
    done ? (
      <Check className="h-3 w-3" />
    ) : (
      <Loader2 className="h-3 w-3 animate-spin" />
    ),
    done ? t("touchSent") : t("touchSending"),
  );
}

const firstLine = (text: string) =>
  text.replace(/\s+/g, " ").trim().slice(0, 120);
