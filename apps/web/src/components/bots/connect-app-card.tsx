"use client";

// "Connect MongoDB" inside a bot's chat (spec 35). The bot ends a reply with a
// connect-app block when a task needs an app it does not have; this card
// opens that app's connect form — the same as Connect Apps — which saves
// straight to Nexus, so the connection string never goes through the chat.
// Once saved, the chat tells the bot, whose next message has the app's tools.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";

import { BotAvatar } from "@/components/bots/bot-avatar";
import { AppIcon, McpSetup } from "@/components/connectors/connect-apps";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { GoogleAccounts } from "@/components/vault/google-accounts";
import { useT } from "@/i18n/provider";
import { connectedAnswer } from "@/lib/bot-connect";
import { connectorById, googleAppOf } from "@/lib/connectors";
import { listConnectors, setConnectorBots } from "@/services/connectors";

export function ConnectAppCard({
  app,
  reason,
  bot,
  disabled,
  onConnected,
}: {
  app: string;
  reason: string | null;
  bot: { id: string; name: string; shape: string; color: string };
  /** An older card, or one already answered: shown, not usable. */
  disabled: boolean;
  onConnected: (message: string) => void;
}) {
  const t = useT("bots");
  const tc = useT("common");
  const def = connectorById(app);
  const qc = useQueryClient();
  const { data: statuses, isLoading } = useQuery({ queryKey: ["connectors"], queryFn: listConnectors });
  const status = statuses?.find((s) => s.id === app);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);

  const finish = () => {
    setDone(true);
    setOpen(false);
    onConnected(connectedAnswer(def?.name ?? app));
  };

  // Connected, but for other bots only: one tap lets this one use it too.
  const allowed = Boolean(status?.connected && (status.botIds === null || status.botIds.includes(bot.id)));
  const shareable = Boolean(status?.connected && !allowed && def?.kind === "mcp");
  const share = useMutation({
    mutationFn: () => setConnectorBots(app, [...(status?.botIds ?? []), bot.id]),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["connectors"] });
      finish();
    },
  });

  if (!def) return null;
  const ready = done || (allowed && def.kind === "mcp");

  return (
    <div className="w-full max-w-[560px] space-y-1.5">
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3">
        <AppIcon id={def.id} size={36} />
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-medium">{def.name}</p>
          <p className="truncate text-[12px] text-muted-foreground">
            {reason ? t("connectAppNeedsIt", { name: bot.name, reason }) : def.tagline}
          </p>
        </div>
        {isLoading ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
        ) : ready ? (
          <span className="flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 px-3 py-1 text-[12px] text-emerald-500">
            <Check className="h-3.5 w-3.5" />
            {t("connectAppConnected")}
          </span>
        ) : shareable ? (
          <button
            type="button"
            disabled={disabled || share.isPending}
            onClick={() => share.mutate()}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-foreground px-3.5 py-1.5 text-[12.5px] font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50"
          >
            {share.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t("connectAppLetUse", { name: bot.name })}
          </button>
        ) : (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setOpen(true)}
            className="shrink-0 rounded-full bg-foreground px-3.5 py-1.5 text-[12.5px] font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50"
          >
            {t("connectAppConnect")}
          </button>
        )}
      </div>
      <p className="px-2 text-[11px] text-muted-foreground">
        {shareable
          ? t("connectAppSharedElsewhere", { app: def.name })
          : t("connectAppSavedHint")}
        {share.isError && <span className="text-destructive"> {t("connectAppNotSaved")}</span>}
      </p>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto p-6 sm:max-w-[480px]">
          <div className="flex items-center justify-center gap-3 pt-2">
            <BotAvatar shape={bot.shape} color={bot.color} size={52} looking />
            <span className="flex gap-1" aria-hidden>
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-1 w-1 rounded-full bg-muted-foreground/60" />
              ))}
            </span>
            <AppIcon id={def.id} size={52} />
          </div>
          <DialogTitle className="pt-4 text-center text-[19px] leading-snug font-medium">{t("connectAppDialogTitle", { app: def.name })}</DialogTitle>
          <DialogDescription className="pt-1 pb-5 text-center text-[13px]">
            {reason ? t("connectAppNeedsItSentence", { name: bot.name, reason }) : def.tagline}
          </DialogDescription>
          {def.kind === "native" ? (
            <div className="space-y-4">
              <GoogleAccounts app={googleAppOf(def.id) ?? "gmail"} />
              <button
                type="button"
                onClick={finish}
                className="w-full rounded-full bg-foreground px-4 py-2 text-[13px] font-medium text-background hover:opacity-85"
              >
                {tc("done")}
              </button>
            </div>
          ) : (
            <McpSetup key={status?.updatedAt ?? "new"} def={def} status={status} defaultBotIds={[bot.id]} onSaved={finish} />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
