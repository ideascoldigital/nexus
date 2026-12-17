"use client";

// A message a bot wrote for a person to approve before it goes out on a channel
// (spec 43), the same shape `bot-mail-card.tsx` gives email. Send hands the
// final text back to the bot, which sends it from the channel it is signed
// into; the card then follows that run.
//
// This card IS the approval. "Un sí explícito para cada envío; un plan acordado
// no autoriza enviar" only holds because the bot has no way to send without the
// tap here, which is an API call and not something it can write for itself.

import { useLayoutEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, Clock, Loader2, MessageSquare, X } from "lucide-react";

import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import { channelById } from "@/lib/bot-channels";
import { touchRun, type TouchDraft, type TouchState } from "@/lib/bot-touch";
import { cn } from "@/lib/utils";
import { actOnBotTouch, type BotRun } from "@/services/bots";

type Props = {
  botId: string;
  runId: string;
  index: number;
  draft: TouchDraft;
  state: TouchState[string] | undefined;
  /** The run that sends this card, once you pressed Send (from the feed). */
  sendRun: BotRun | undefined;
  onChange: () => void;
  /** Inside a batch (bot-touch-batch.tsx): the text lives in the list, which approves it with the rest. */
  value?: TouchDraft;
  onEdit?: (touch: TouchDraft) => void;
  hideActions?: boolean;
};

export function TouchCard({ botId, runId, index, draft, state, sendRun, onChange, value, onEdit, hideActions }: Props) {
  const { toast } = useToast();
  const t = useT("teams");
  const tc = useT("common");
  const [own, setOwn] = useState<TouchDraft>(draft);
  const touch = value ?? own;
  const setTouch: (touch: TouchDraft) => void = onEdit ?? setOwn;
  const box = useRef<HTMLTextAreaElement>(null);
  const act = useMutation({
    mutationFn: (action: "send" | "discard") =>
      actOnBotTouch(botId, runId, { index, action, ...(action === "discard" ? {} : { touch }) }),
    onSuccess: onChange,
    onError: (err) =>
      toast({
        title: t("batchFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  // Grow with the text, like the composer: a message you cannot see whole is one
  // you approve without reading.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [touch.text, state?.status]);

  const who = draft.prospect || draft.to;
  if (state?.status === "discarded") {
    return (
      <p className="flex items-center gap-1.5 px-1 text-[12px] text-muted-foreground">
        <X className="h-3 w-3" />
        {t("touchDiscardedFor", { who })}
      </p>
    );
  }

  const sent = state?.status === "sent" ? state : null;
  const delivered = state?.status === "delivered" ? state : null;
  const scheduled = state?.status === "scheduled" ? state : null;
  const failed = sent && (sendRun?.status === "error" || sendRun?.status === "canceled");
  const locked = Boolean((sent && !failed) || delivered || scheduled);
  const shown = delivered
    ? delivered.touch
    : scheduled
      ? scheduled.touch
    : locked && sendRun
      ? (touchRun(sendRun.prompt)?.touch ?? touch)
      : touch;
  const channel = channelById(draft.channel);
  const busy = act.isPending;

  return (
    <div className="w-full max-w-[560px] overflow-hidden rounded-2xl bg-card">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-4 py-2.5 text-[12px] text-muted-foreground">
        <MessageSquare className="h-3.5 w-3.5 shrink-0" />
        <span className="font-semibold text-foreground">{who}</span>
        <span className="truncate">
          · {draft.prospect ? `${draft.to} · ` : ""}
          {channel?.label ?? draft.channel}
        </span>
        <span className="flex-1" />
        {draft.touch ? (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-foreground/80">
            {draft.of
              ? t("touchNumberOf", { n: draft.touch, of: draft.of })
              : t("touchNumber", { n: draft.touch })}
          </span>
        ) : null}
      </div>

      {/* What the last touch was: the card has to show this is not a repeat. */}
      {draft.previous ? (
        <p className="border-b border-border/60 px-4 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
          {draft.previous}
        </p>
      ) : null}

      <div className="px-4 pt-3">
        <textarea
          ref={box}
          value={shown.text}
          readOnly={locked}
          onChange={(e) => setTouch({ ...touch, text: e.target.value })}
          rows={3}
          className={cn(
            "w-full resize-none rounded-lg border border-border bg-background px-3 py-2.5 text-[13px] leading-relaxed outline-none",
            locked ? "text-muted-foreground" : "focus:border-ring",
          )}
          aria-label={t("touchMessageFor", { who })}
        />
      </div>

      {/* What the teammate who checks the tone changed (spec 43). */}
      {draft.review ? (
        <p className="mx-4 mt-2.5 rounded-r-md border-l-2 border-l-primary/60 bg-muted/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
          {draft.review}
        </p>
      ) : null}

      {hideActions ? (
        <div className="h-3" />
      ) : (
        <div className="mt-3 flex items-center gap-2 border-t border-border bg-muted/30 px-4 py-2.5">
          {scheduled ? (
            <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              {t("touchLeavesAt", {
                time: new Date(scheduled.at).toLocaleTimeString(t.locale, { hour: "numeric", minute: "2-digit" }),
              })}
            </span>
          ) : locked ? (
            <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
              {sendRun?.status === "completed" || delivered ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  {t("touchSent")}
                </>
              ) : (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {t("touchSendingEllipsis")}
                </>
              )}
            </span>
          ) : (
            <>
              <button
                type="button"
                disabled={busy || !touch.text.trim()}
                onClick={() => act.mutate("send")}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-[12.5px] font-semibold text-primary-foreground disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {failed ? tc("retry") : tc("send")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => act.mutate("discard")}
                className="min-h-9 rounded-lg px-3 text-[12.5px] text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                {tc("discard")}
              </button>
              <span className="flex-1" />
              <span className="text-[10.5px] text-muted-foreground">
                {channel && channel.caps.identity !== "business_account" ? t("touchFromYourAccount") : ""}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
