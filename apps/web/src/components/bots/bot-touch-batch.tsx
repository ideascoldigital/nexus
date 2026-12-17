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

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const midnight = (d: Date) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** When one leaves, said as a person would: approved after hours, "now" would be a lie. */
const when = (iso: string, now = new Date()) => {
  const at = new Date(iso);
  if (at.getTime() - now.getTime() < 60_000) return "ya";
  const days = Math.round((midnight(at) - midnight(now)) / 86_400_000);
  if (days <= 0) return `a las ${clock(iso)}`;
  if (days === 1) return `mañana a las ${clock(iso)}`;
  return `el ${at.toLocaleDateString([], { month: "short", day: "numeric" })} a las ${clock(iso)}`;
};

const every = (ms: number) => {
  const mins = Math.round(ms / 60_000);
  return mins >= 60
    ? `${Math.round(mins / 6) / 10} horas`
    : `${mins} minuto${mins === 1 ? "" : "s"}`;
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
  const [open, setOpen] = useState<number | null>(null);
  const [edits, setEdits] = useState<Record<number, TouchDraft>>({});
  const [plan, setPlan] = useState<MailBatchPlan | null>(null);

  const rows = only ?? drafts.map((_, i) => i);
  const touchAt = (i: number) => edits[i] ?? drafts[i]!;
  const pending = rows.filter((i) => !state[i]);
  const items = () => pending.map((i) => ({ index: i, touch: touchAt(i) }));
  const failed = (err: unknown) =>
    toast({
      title: "No se pudo",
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
        {rows.length} mensajes{channel ? ` · ${channel.label}` : ""}
        {pending.length > 0 && pending.length < rows.length && (
          <span>· faltan {pending.length} por aprobar</span>
        )}
      </div>

      <div className="divide-y divide-border/70">
        {rows.map((i) => {
          const isOpen = open === i;
          const st = state[i];
          const t = touchAt(i);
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
                      {t.prospect || t.to}
                      {t.touch ? (
                        <span className="text-muted-foreground">
                          {" "}
                          · toque {t.touch}
                        </span>
                      ) : null}
                    </span>
                    {!isOpen && (
                      <span className="block truncate text-[12px] text-muted-foreground">
                        {firstLine(t.text)}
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
                    aria-label={`Descartar el mensaje para ${t.prospect || t.to}`}
                    title="Descartar"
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
                    value={t}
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
            Salen de uno en uno, no todos a la vez.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => ask.mutate()}
            className="flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Aprobar {pending.length}
          </button>
        </div>
      )}

      <Dialog open={plan !== null} onOpenChange={(v) => !v && setPlan(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿Enviar estos {plan?.count} mensajes?</DialogTitle>
          </DialogHeader>
          {plan && (
            <div className="space-y-3 text-[13px] leading-relaxed text-muted-foreground">
              <p className="text-foreground">
                Uno cada {every(plan.everyMs)}. El primero sale{" "}
                {when(plan.firstAt)} y el último {when(plan.lastAt)}
                {plan.hours
                  ? `: el canal solo escribe entre ${plan.hours}`
                  : ""}
                .
              </p>
              <div className="flex gap-2.5 rounded-xl bg-muted/50 p-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1.5">
                  <p>Lo que hace que marquen un número, de más a menos:</p>
                  <ul className="list-disc space-y-1 pl-4">
                    <li>
                      <span className="text-foreground">
                        Que lo reporten o lo bloqueen.
                      </span>{" "}
                      No te castigan por enviar mucho, sino por cuántos lo
                      reportan.
                    </li>
                    <li>
                      <span className="text-foreground">
                        Que los textos se parezcan.
                      </span>{" "}
                      El mismo mensaje a muchos números es la señal más fuerte,
                      y esperar entre uno y otro no cambia eso.
                    </li>
                    <li>
                      <span className="text-foreground">El ritmo.</span> Para
                      eso es la espera entre mensajes.
                    </li>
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
              Cancelar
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
              Enviarlos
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
  if (!state) return null;
  const label = (icon: React.ReactNode, text: string) => (
    <span className="flex shrink-0 items-center gap-1 text-[11.5px] text-muted-foreground">
      {icon}
      {text}
    </span>
  );
  if (state.status === "discarded") return label(null, "Descartado");
  if (state.status === "scheduled")
    return label(<Clock className="h-3 w-3" />, clock(state.at));
  if (state.status === "delivered")
    return label(<Check className="h-3 w-3" />, "Enviado");
  if (run?.status === "error" || run?.status === "canceled")
    return label(<X className="h-3 w-3" />, "No salió");
  const done = run?.status === "completed";
  return label(
    done ? (
      <Check className="h-3 w-3" />
    ) : (
      <Loader2 className="h-3 w-3 animate-spin" />
    ),
    done ? "Enviado" : "Enviando",
  );
}

const firstLine = (text: string) =>
  text.replace(/\s+/g, " ").trim().slice(0, 120);
