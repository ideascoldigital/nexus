"use client";

// Several emails in one reply (spec 43). Twelve full cards is twelve screens of
// scrolling and twelve taps, and a design that asks for twelve taps gets twelve
// taps without reading — which is the thing per-message approval was supposed to
// buy. So they come as one list you read at a glance, any row opens in place to
// edit, and one approval covers the set.
//
// The set stays a gate: it is closed, and it was shown. What it never becomes is
// "send whatever this bot prepares". And approving does not send — each one gets
// its turn (bot-pace.ts) and leaves alone, because a dozen emails landing in a
// dozen seconds is what a mailbox reads as a blast.

import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, ChevronRight, Clock, Loader2, Mail, X } from "lucide-react";
import { useState } from "react";

import { MailCard } from "@/components/bots/bot-mail-card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import type { MailDraft, MailState } from "@/lib/bot-mail";
import { actOnBotMail, approveBotMailBatch, type BotRun, type MailBatchPlan } from "@/services/bots";

type Props = {
  botId: string;
  runId: string;
  drafts: MailDraft[];
  state: MailState;
  sendRunFor: (index: number) => BotRun | undefined;
  onChange: () => void;
};

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/**
 * When one of them leaves, said the way a person would. A batch approved outside
 * the channel's hours starts in the next window, so "now" has to be earned — the
 * time alone would read as today and be a lie.
 */
const when = (iso: string, now = new Date()) => {
  const at = new Date(iso);
  if (at.getTime() - now.getTime() < 60_000) return "now";
  const days = Math.round((midnight(at) - midnight(now)) / 86_400_000);
  if (days <= 0) return `at ${clock(iso)}`;
  if (days === 1) return `tomorrow at ${clock(iso)}`;
  return `on ${at.toLocaleDateString([], { month: "short", day: "numeric" })} at ${clock(iso)}`;
};

const every = (ms: number) => {
  const mins = Math.round(ms / 60_000);
  return mins >= 60 ? `${Math.round(mins / 6) / 10} hours` : `${mins} minute${mins === 1 ? "" : "s"}`;
};

export function MailBatch({ botId, runId, drafts, state, sendRunFor, onChange }: Props) {
  const { toast } = useToast();
  const [open, setOpen] = useState<number | null>(null);
  const [edits, setEdits] = useState<Record<number, MailDraft>>({});
  const [plan, setPlan] = useState<MailBatchPlan | null>(null);

  const mailAt = (i: number) => edits[i] ?? drafts[i]!;
  const pending = drafts.map((_, i) => i).filter((i) => !state[i]);

  const ask = useMutation({
    mutationFn: () =>
      approveBotMailBatch(botId, runId, {
        action: "send",
        items: pending.map((i) => ({ index: i, mail: mailAt(i) })),
        preview: true,
      }),
    onSuccess: setPlan,
    onError: (err) => toast({ title: "Could not do that", description: msg(err), variant: "destructive" }),
  });

  const approve = useMutation({
    mutationFn: () =>
      approveBotMailBatch(botId, runId, {
        action: "send",
        items: pending.map((i) => ({ index: i, mail: mailAt(i) })),
      }),
    onSuccess: () => {
      setPlan(null);
      onChange();
    },
    onError: (err) => toast({ title: "Could not do that", description: msg(err), variant: "destructive" }),
  });

  const discard = useMutation({
    mutationFn: (index: number) => actOnBotMail(botId, runId, { index, action: "discard" }),
    onSuccess: onChange,
    onError: (err) => toast({ title: "Could not do that", description: msg(err), variant: "destructive" }),
  });

  const busy = ask.isPending || approve.isPending;

  return (
    <div className="w-full max-w-[560px] rounded-2xl bg-card px-4 pt-3.5 pb-3">
      <div className="flex items-center gap-2 pb-2.5 text-[12px] text-muted-foreground">
        <Mail className="h-3.5 w-3.5" />
        {drafts.length} emails
        {pending.length > 0 && pending.length < drafts.length && <span>· {pending.length} still to approve</span>}
      </div>

      <div className="divide-y divide-border/70">
        {drafts.map((draft, i) => {
          const isOpen = open === i;
          const st = state[i];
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
                      {mailAt(i).subject || "(no subject)"}
                      <span className="text-muted-foreground"> · {mailAt(i).to}</span>
                    </span>
                    {!isOpen && (
                      <span className="block truncate text-[12px] text-muted-foreground">{firstLine(mailAt(i).body)}</span>
                    )}
                  </span>
                </button>
                <RowState state={st} run={sendRunFor(i)} />
                {!st && (
                  <button
                    type="button"
                    disabled={discard.isPending || busy}
                    onClick={() => discard.mutate(i)}
                    aria-label={`Discard "${mailAt(i).subject || mailAt(i).to}"`}
                    className="shrink-0 p-1 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {isOpen && (
                <div className="pb-3">
                  <MailCard
                    botId={botId}
                    runId={runId}
                    index={i}
                    draft={draft}
                    state={st}
                    sendRun={sendRunFor(i)}
                    onChange={onChange}
                    value={mailAt(i)}
                    onEdit={(m) => setEdits({ ...edits, [i]: m })}
                    hideActions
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
            They go out one at a time, not all at once.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => ask.mutate()}
            className="flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Approve {pending.length}
          </button>
        </div>
      )}

      <Dialog open={plan !== null} onOpenChange={(v) => !v && setPlan(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Send these {plan?.count} emails?</DialogTitle>
          </DialogHeader>
          {plan && (
            <div className="space-y-3 text-[13px] leading-relaxed text-muted-foreground">
              <p className="text-foreground">
                One every {every(plan.everyMs)}. The first leaves {when(plan.firstAt)} and the last{" "}
                {when(plan.lastAt)}
                {plan.hours ? ` — your channel only writes between ${plan.hours}` : ""}.
              </p>
              <div className="flex gap-2.5 rounded-xl bg-muted/50 p-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1.5">
                  <p>Sending many at once is read as spam, and three things weigh in it:</p>
                  <ul className="list-disc space-y-1 pl-4">
                    <li>
                      <span className="text-foreground">The pace</span> — this is what the wait between them is for.
                    </li>
                    <li>
                      <span className="text-foreground">How alike they read.</span> Near-identical text to many addresses
                      is the strongest signal, and the wait does nothing about it.
                    </li>
                    <li>
                      <span className="text-foreground">Bounces.</span>{" "}
                      Addresses that don&rsquo;t exist cost more than volume does.
                    </li>
                  </ul>
                  <p>Your provider also caps how many you may send in a day; this does not check that cap.</p>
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
              Cancel
            </button>
            <button
              type="button"
              disabled={approve.isPending}
              onClick={() => approve.mutate()}
              className="flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50"
            >
              {approve.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Send them
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RowState({ state, run }: { state: MailState[string] | undefined; run: BotRun | undefined }) {
  if (!state) return null;
  if (state.status === "discarded") {
    return <span className="shrink-0 text-[11.5px] text-muted-foreground">Discarded</span>;
  }
  if (state.status === "scheduled") {
    return (
      <span className="flex shrink-0 items-center gap-1 text-[11.5px] text-muted-foreground">
        <Clock className="h-3 w-3" />
        {clock(state.at)}
      </span>
    );
  }
  if (state.status === "delivered") {
    return (
      <span className="flex shrink-0 items-center gap-1 text-[11.5px] text-muted-foreground">
        <Check className="h-3 w-3" />
        {state.mode === "send" ? "Sent" : "Draft"}
      </span>
    );
  }
  const done = run && run.status !== "queued" && run.status !== "running";
  return (
    <span className="flex shrink-0 items-center gap-1 text-[11.5px] text-muted-foreground">
      {done ? <Check className="h-3 w-3" /> : <Loader2 className="h-3 w-3 animate-spin" />}
      {done ? (state.mode === "send" ? "Sent" : "Draft") : "Sending"}
    </span>
  );
}

const firstLine = (body: string) => body.replace(/\s+/g, " ").trim().slice(0, 120);

const msg = (err: unknown) => (err instanceof Error ? err.message : undefined);
