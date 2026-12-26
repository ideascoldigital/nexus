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
import { botPath } from "@/lib/bot-handoffs";
import { freshNotifications, isInOpenChat, type OpenChat } from "@/lib/bot-notifications";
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
/** The window is in front of the user: shown, and the app is the one with focus. */
function lookingAtWindow(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus();
}

/**
 * Tells the server which chat this window shows while the user is looking at
 * it (lib/chat-presence), so a run that ends there calls and messages no one.
 * Again every 15 seconds, at once on any change, and null when it goes away.
 */
export function ChatPresence({ botId }: { botId: string | null }) {
  const viewer = useRef<string | null>(null);
  useEffect(() => {
    viewer.current ??= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    let last: string | null | undefined;
    const send = (force = false) => {
      const now = lookingAtWindow() ? botId : null;
      if (!force && now === last && now === null) return;
      last = now;
      void fetch("/api/bots/presence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ viewer: viewer.current, botId: now }),
        keepalive: true,
      }).catch(() => {});
    };
    const onChange = () => send(true);
    send(true);
    const timer = setInterval(() => send(), 15_000);
    window.addEventListener("focus", onChange);
    window.addEventListener("blur", onChange);
    document.addEventListener("visibilitychange", onChange);
    window.addEventListener("pagehide", onChange);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onChange);
      window.removeEventListener("blur", onChange);
      document.removeEventListener("visibilitychange", onChange);
      window.removeEventListener("pagehide", onChange);
      // Off this chat (another bot, or the page leaves).
      void fetch("/api/bots/presence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ viewer: viewer.current, botId: null }),
        keepalive: true,
      }).catch(() => {});
    };
  }, [botId]);
  return null;
}

export function BotNotifier({ openChat = null }: { openChat?: OpenChat | null }) {
  const t = useT("bots");
  const { data } = useBotNotifications();
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const { fresh, known: next } = freshNotifications(data, known.current);
    known.current = next;
    if (!fresh.length || !systemNotificationsOn()) return;
    // In the chat, with the window in front: it is already on screen.
    const looking = lookingAtWindow();
    for (const n of fresh) {
      if (looking && isInOpenChat(n, openChat)) continue;
      void showSystemNotification(notificationTitle(t, n), n.summary || (n.projectName ?? ""), botPath({ botId: n.botId, conversationId: n.conversationId ?? null }));
    }
    // A new object each render; what it names is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, openChat?.botId, openChat?.conversationId, t]);
  return null;
}

/** The bell: who needs you, and what finished, newest first. */
export function BotNotificationBell({
  onOpenBot,
  openChat = null,
}: {
  onOpenBot: (botId: string, conversationId?: string | null) => void;
  /** The chat on screen: what happens in it is already in front of you, so it is not listed. */
  openChat?: OpenChat | null;
}) {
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
    // Only chats you do not have open: the one on screen is already in front of you.
    const list = (data ?? []).filter((n) => !isInOpenChat(n, openChat));
    const waiting = list.filter((n) => n.waiting);
    const finished = list.filter((n) => !n.waiting);
    // A question counts until it is answered; a finished run until it is seen.
    const unseen = finished.filter((n) => !seen || n.at > seen).length;
    return { waiting, finished, count: waiting.length + unseen };
  }, [data, seen, openChat]);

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
    onOpenBot(n.botId, n.conversationId);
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
