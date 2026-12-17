"use client";

// Bots that need the user or just finished (spec 31): a bell with the list,
// and a system notification (macOS, Windows, or the browser's) for each new
// one — so a teammate's question doesn't wait until someone looks.

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";
import { Bell, CircleAlert, CircleCheck, CircleX } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { freshNotifications } from "@/lib/bot-notifications";
import {
  askNotificationPermission,
  getBotNotifications,
  lastSeen,
  markSeen,
  setSystemNotificationsOn,
  showSystemNotification,
  systemNotificationsOn,
  type BotNotification,
} from "@/services/bot-notifications";

const QUERY_KEY = ["bot-notifications"];

/** What the notification says about a run: it needs the user, it failed, or it finished. */
function notificationTitle(t: Translator<"bots">, n: { botName: string; status: string; needsInput: boolean }) {
  if (n.needsInput) return t("notifNeedsHelp", { name: n.botName });
  if (n.status === "error") return t("notifProblem", { name: n.botName });
  return t("notifFinished", { name: n.botName });
}

function useBotNotifications() {
  return useQuery({ queryKey: QUERY_KEY, queryFn: getBotNotifications, refetchInterval: 8_000 });
}

/**
 * Posts a system notification for each run that finished or asked since the
 * page loaded. Not for the chat the user is looking at in a focused window:
 * they are already reading it. Renders nothing.
 */
export function BotNotifier({ activeBotId = null }: { activeBotId?: string | null }) {
  const t = useT("bots");
  const { data } = useBotNotifications();
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const { fresh, known: next } = freshNotifications(data, known.current);
    known.current = next;
    if (!fresh.length || !systemNotificationsOn()) return;
    const looking = typeof document !== "undefined" && document.hasFocus();
    for (const n of fresh) {
      if (looking && n.botId === activeBotId) continue;
      void showSystemNotification(notificationTitle(t, n), n.summary || (n.projectName ?? ""));
    }
  }, [data, activeBotId, t]);
  return null;
}

/** The bell: who needs you, and what finished, newest first. */
export function BotNotificationBell({ onOpenBot }: { onOpenBot: (botId: string) => void }) {
  const t = useT("bots");
  const { data } = useBotNotifications();
  const [open, setOpen] = useState(false);
  // The mark as it was when the panel opened, so items don't change under the cursor.
  const [seenAtOpen, setSeenAtOpen] = useState<string | null>(null);
  // Read on first render: the bots view renders on the client only.
  const [seen, setSeen] = useState<string | null>(() => (typeof window === "undefined" ? null : lastSeen()));
  const [system, setSystem] = useState(() => (typeof window === "undefined" ? true : systemNotificationsOn()));

  const onOpenChange = (next: boolean) => {
    if (next) {
      setSeenAtOpen(lastSeen());
      markSeen();
      setSeen(new Date().toISOString());
    }
    setOpen(next);
  };

  const { waiting, finished, count } = useMemo(() => {
    const list = data ?? [];
    const waiting = list.filter((n) => n.waiting);
    const finished = list.filter((n) => !n.waiting);
    // A question counts until it is answered; a finished run until it is seen.
    const unseen = finished.filter((n) => !seen || n.at > seen).length;
    return { waiting, finished, count: waiting.length + unseen };
  }, [data, seen]);

  const toggleSystem = async (on: boolean) => {
    if (on && !(await askNotificationPermission())) {
      setSystem(false);
      setSystemNotificationsOn(false);
      return;
    }
    setSystem(on);
    setSystemNotificationsOn(on);
  };

  const go = (n: BotNotification) => {
    onOpenBot(n.botId);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            className="relative shrink-0 rounded-full"
            aria-label={count ? t("notifLabelCount", { count }) : t("notifTitle")}
            title={count ? t("notifCount", { count }) : t("notifTitle")}
          />
        }
      >
        <Bell className="h-3.5 w-3.5" />
        {count > 0 && (
          <span
            className={`absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-semibold text-background ${
              waiting.length ? "bg-amber-400" : "bg-primary"
            }`}
          >
            {count > 9 ? "9+" : count}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 gap-0 p-0">
        <div className="border-b border-border/60 px-3 py-2 text-xs font-semibold">{t("notifTitle")}</div>
        <div className="max-h-[26rem] overflow-y-auto">
          {!waiting.length && !finished.length && (
            <p className="px-3 py-6 text-center text-[11.5px] text-muted-foreground">{t("notifEmpty")}</p>
          )}
          {waiting.length > 0 && (
            <Section title={t("notifSectionWaiting")}>
              {waiting.map((n) => (
                <Row key={n.id} n={n} unread onSelect={go} />
              ))}
            </Section>
          )}
          {finished.length > 0 && (
            <Section title={t("notifSectionFinished")}>
              {finished.map((n) => (
                <Row key={n.id} n={n} unread={!seenAtOpen || n.at > seenAtOpen} onSelect={go} />
              ))}
            </Section>
          )}
        </div>
        <label className="flex items-center gap-2 border-t border-border/60 px-3 py-2 text-[11.5px] text-muted-foreground">
          <span className="flex-1">{t("notifSystem")}</span>
          <Switch checked={system} onCheckedChange={(on) => void toggleSystem(on)} aria-label={t("notifSystem")} />
        </label>
      </PopoverContent>
    </Popover>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="py-1">
      <p className="px-3 py-1 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</p>
      {children}
    </div>
  );
}

function Row({ n, unread, onSelect }: { n: BotNotification; unread: boolean; onSelect: (n: BotNotification) => void }) {
  const t = useT("bots");
  const Icon = n.waiting ? CircleAlert : n.status === "error" ? CircleX : CircleCheck;
  const tone = n.waiting ? "text-amber-400" : n.status === "error" ? "text-destructive" : "text-emerald-400";
  return (
    <button
      type="button"
      onClick={() => onSelect(n)}
      className={`flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-accent ${unread ? "" : "opacity-60"}`}
    >
      <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${tone}`} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium">{notificationTitle(t, { ...n, needsInput: n.waiting })}</span>
        {n.summary && <span className="line-clamp-2 text-[11px] text-muted-foreground">{n.summary}</span>}
        <span className="block truncate text-[10px] text-muted-foreground/80">
          {n.projectName ? `${n.projectName} · ` : ""}
          {formatDistanceToNow(new Date(n.at), { addSuffix: true, locale: t.locale === "es" ? es : undefined })}
        </span>
      </span>
    </button>
  );
}
