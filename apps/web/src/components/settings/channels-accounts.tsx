"use client";

// Connect apps → Communications and Accounts (spec 39), in the same look as
// "Apps for bots": a list of apps with Connected / Connect, and one app's page
// with a back link. Communications are Telegram and Slack (where Nexus
// notifies you and takes replies), WhatsApp through Simplifybot, and calls
// through ElevenLabs — those two are catalog connectors (D-122, D-123), set
// up with the same form as in "Apps for bots". Accounts are GitHub, GitLab
// and ClickUp (where it reads issues and repositories).

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Loader2 } from "lucide-react";

import { ClickUpAccountsSection } from "@/components/clickup/clickup-accounts-section";
import { AppIcon, McpSetup } from "@/components/connectors/connect-apps";
import { GitHubAccountsSection } from "@/components/github/github-accounts-section";
import { GitLabServersSection } from "@/components/gitlab/gitlab-servers-section";
import { Button } from "@/components/ui/button";
import { QrCode } from "@/components/ui/qr-code";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { connectorById } from "@/lib/connectors";
import { listConnectors } from "@/services/connectors";
import { getSlackStatus, getTelegramBot } from "@/services/sandbox";
import { openExternal } from "@/services/updates";

type Setting = { key: string; value: string };

export type KeyField = { key: string; label: string; help: string; placeholder: string; secret: boolean };

export type App = {
  id: string;
  name: string;
  /** The Settings row's provider label, when it is not the id (legacy AI keys). */
  providerName?: string;
  tagline: string;
  steps?: string[];
  fields?: KeyField[];
  /** A catalog connector (lib/connectors), set up with its own form. */
  connector?: boolean;
};

const communications = (t: Translator<"settings">): App[] => [
  {
    id: "telegram",
    name: "Telegram",
    tagline: t("channelsAccountsTelegramTagline"),
    steps: [t("channelsAccountsTelegramStep1"), t("channelsAccountsTelegramStep2"), t("channelsAccountsTelegramStep3")],
    fields: [
      { key: "telegram_bot_token", label: t("channelsAccountsBotToken"), help: t("channelsAccountsTelegramTokenHelp"), placeholder: "123456789:AAF…", secret: true },
      { key: "telegram_chat_id", label: t("channelsAccountsTelegramChatId"), help: t("channelsAccountsTelegramChatIdHelp"), placeholder: "123456789", secret: false },
    ],
  },
  {
    id: "slack",
    name: "Slack",
    tagline: t("channelsAccountsSlackTagline"),
    steps: [t("channelsAccountsSlackStep1"), t("channelsAccountsSlackStep2"), t("channelsAccountsSlackStep3")],
    fields: [
      { key: "slack_bot_token", label: t("channelsAccountsBotToken"), help: "xoxb-…", placeholder: "xoxb-…", secret: true },
      { key: "slack_app_token", label: t("channelsAccountsSlackAppToken"), help: t("channelsAccountsSlackAppTokenHelp"), placeholder: "xapp-…", secret: true },
      { key: "slack_channel_id", label: t("channelsAccountsSlackChannel"), help: t("channelsAccountsSlackChannelHelp"), placeholder: "#nexux-notifications", secret: false },
    ],
  },
  {
    id: "whatsapp",
    name: "WhatsApp (Simplifybot)",
    tagline: t("channelsAccountsWhatsappTagline"),
    connector: true,
  },
  {
    id: "elevenlabs-calls",
    name: t("channelsAccountsCallsName"),
    tagline: t("channelsAccountsCallsTagline"),
    connector: true,
  },
];

const accounts = (t: Translator<"settings">): App[] => [
  { id: "github", name: "GitHub", tagline: t("channelsAccountsGithubTagline") },
  { id: "gitlab", name: "GitLab", tagline: t("channelsAccountsGitlabTagline") },
  { id: "clickup", name: "ClickUp", tagline: t("channelsAccountsClickupTagline") },
];

export function ChannelsAndAccounts({ kind }: { kind: "communications" | "accounts" }) {
  const t = useT("settings");
  const apps = kind === "communications" ? communications(t) : accounts(t);
  const [openId, setOpenId] = useState<string | null>(null);
  const status = useAppStatus();
  const connectors = useQuery({ queryKey: ["connectors"], queryFn: listConnectors });
  const open = apps.find((a) => a.id === openId);

  if (open) {
    return (
      <div className="space-y-5">
        <button type="button" onClick={() => setOpenId(null)} className="flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-3.5 w-3.5" />
          {kind === "communications" ? t("channelsAccountsAllChannels") : t("channelsAccountsAllAccounts")}
        </button>
        <div className="flex items-center gap-3">
          <AppIcon id={open.id} size={48} />
          <div className="min-w-0 flex-1">
            <h3 className="text-[16px] font-semibold">{open.name}</h3>
            <p className="text-[12.5px] text-muted-foreground">{open.tagline}</p>
          </div>
          {status[open.id]?.connected && (
            <span className="text-[12.5px] font-medium text-emerald-500">{status[open.id]?.as ?? t("channelsAccountsConnected")}</span>
          )}
        </div>
        {open.connector ? (
          <McpSetup
            key={connectors.data?.find((c) => c.id === open.id)?.updatedAt ?? "new"}
            def={connectorById(open.id)!}
            status={connectors.data?.find((c) => c.id === open.id)}
            onDisconnected={() => setOpenId(null)}
          />
        ) : open.fields ? (
          <KeysForm app={open} />
        ) : open.id === "github" ? (
          <GitHubAccountsSection bare />
        ) : open.id === "gitlab" ? (
          <GitLabServersSection bare />
        ) : (
          <ClickUpAccountsSection bare />
        )}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
      {apps.map((a) => {
        const s = status[a.id];
        return (
          <button
            key={a.id}
            type="button"
            onClick={() => setOpenId(a.id)}
            className="group flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left transition-colors hover:bg-accent/50"
          >
            <AppIcon id={a.id} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium">{a.name}</span>
              <span className="block truncate text-[12px] text-muted-foreground">{s?.connected && s.as ? s.as : a.tagline}</span>
            </span>
            {s?.connected ? (
              <span className="shrink-0 px-3 text-[12.5px] font-medium text-emerald-500">{t("channelsAccountsConnected")}</span>
            ) : (
              <span className="shrink-0 rounded-full bg-accent px-4 py-1.5 text-[12.5px] font-medium group-hover:bg-accent/80">{t("channelsAccountsConnect")}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Who each app is connected as, for the list's Connected / Connect. */
function useAppStatus(): Record<string, { connected: boolean; as: string | null } | undefined> {
  const t = useT("settings");
  const telegram = useQuery({ queryKey: ["telegram-bot"], queryFn: getTelegramBot, staleTime: 60_000 });
  const slack = useQuery({ queryKey: ["slack-status"], queryFn: getSlackStatus, staleTime: 60_000 });
  const count = (url: string) => async () => {
    const res = await fetch(url);
    return res.ok ? ((await res.json()) as unknown[]).length : 0;
  };
  const github = useQuery({ queryKey: ["github-accounts", "count"], queryFn: count("/api/github/accounts"), staleTime: 30_000 });
  const gitlab = useQuery({ queryKey: ["gitlab-accounts", "count"], queryFn: count("/api/gitlab/accounts"), staleTime: 30_000 });
  const clickup = useQuery({ queryKey: ["clickup-accounts", "count"], queryFn: count("/api/clickup/accounts"), staleTime: 30_000 });
  const connectors = useQuery({ queryKey: ["connectors"], queryFn: listConnectors });
  const connector = (id: string) => {
    const c = connectors.data?.find((x) => x.id === id);
    return c ? { connected: c.connected, as: null } : undefined;
  };
  const n = (v: number | undefined, key: "channelsAccountsAccounts" | "channelsAccountsServers") =>
    v ? { connected: true, as: t(key, { count: v }) } : { connected: false, as: null };
  return {
    telegram: telegram.data
      ? { connected: telegram.data.configured, as: telegram.data.username ? `@${telegram.data.username}` : null }
      : undefined,
    slack: slack.data ? { connected: slack.data.configured, as: slack.data.team } : undefined,
    github: n(github.data, "channelsAccountsAccounts"),
    gitlab: n(gitlab.data, "channelsAccountsServers"),
    clickup: n(clickup.data, "channelsAccountsAccounts"),
    whatsapp: connector("whatsapp"),
    "elevenlabs-calls": connector("elevenlabs-calls"),
  };
}

const field =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring";

/** Telegram / Slack: how to get the keys, then the keys, saved one by one. */
export function KeysForm({ app }: { app: App }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const t = useT("settings");
  const tc = useT("common");
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: async () => {
      const res = await fetch("/api/settings");
      if (!res.ok) throw new Error("Could not load settings");
      return (await res.json()) as Setting[];
    },
  });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["settings"] });
    qc.invalidateQueries({ queryKey: ["telegram-bot"] });
    qc.invalidateQueries({ queryKey: ["slack-status"] });
  };
  const save = useMutation({
    mutationFn: async ({ key, value }: { key: string; value: string }) => {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, value, provider: app.providerName ?? app.id, isActive: true }),
      });
      if (!res.ok) throw new Error(t("channelsAccountsSaveFailed"));
    },
    onSuccess: (_d, { key }) => {
      setDraft((d) => {
        const next = { ...d };
        delete next[key];
        return next;
      });
      refresh();
      toast({ title: t("channelsAccountsSaved") });
    },
    onError: (err) => toast({ title: t("channelsAccountsNotSaved"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (key: string) => {
      const res = await fetch(`/api/settings?key=${encodeURIComponent(key)}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Could not remove it");
    },
    onSuccess: refresh,
  });
  const saved = (key: string) => settings.data?.find((s) => s.key === key) ?? null;

  return (
    <div className="space-y-4">
      {app.steps && (
        <ol className="list-decimal space-y-1.5 rounded-2xl border border-border bg-card/60 py-3.5 pr-4 pl-9 text-[12.5px] text-muted-foreground">
          {app.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      )}
      <div className="space-y-3">
        {app.fields!.map((f) => {
          const current = saved(f.key);
          const editing = f.key in draft || !current;
          return (
            <div key={f.key} className="space-y-1.5">
              <div className="flex items-baseline gap-2 px-1">
                <span className="text-[12.5px] font-medium">{f.label}</span>
                <span className="truncate text-[11.5px] text-muted-foreground">{f.help}</span>
              </div>
              {editing ? (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = (draft[f.key] ?? "").trim();
                    if (value) save.mutate({ key: f.key, value });
                  }}
                >
                  <input
                    type={f.secret ? "password" : "text"}
                    autoComplete="off"
                    value={draft[f.key] ?? ""}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    placeholder={f.placeholder}
                    className={field}
                  />
                  <Button type="submit" size="sm" className="h-9 shrink-0 rounded-lg" disabled={!(draft[f.key] ?? "").trim() || save.isPending}>
                    {save.isPending && save.variables?.key === f.key && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {tc("save")}
                  </Button>
                  {current && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-9 shrink-0 rounded-lg"
                      onClick={() =>
                        setDraft((d) => {
                          const next = { ...d };
                          delete next[f.key];
                          return next;
                        })
                      }
                    >
                      {tc("cancel")}
                    </Button>
                  )}
                </form>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-border bg-card/60 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">
                    {f.secret ? "•••••••••••••" : current!.value}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, [f.key]: "" }))}
                    className="text-[12px] text-muted-foreground hover:text-foreground"
                  >
                    {t("channelsAccountsReplace")}
                  </button>
                  <button
                    type="button"
                    onClick={() => remove.mutate(f.key)}
                    className="text-[12px] text-muted-foreground hover:text-destructive"
                  >
                    {tc("remove")}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {app.id === "telegram" && <TelegramLink tokenSaved={!!saved("telegram_bot_token")} chatValue={saved("telegram_chat_id")?.value ?? null} />}
      {app.id === "telegram" && saved("telegram_bot_token") && (
        <TelegramPrefs value={(key) => saved(key)?.value ?? null} onSave={(key, value) => save.mutate({ key, value })} />
      )}
    </div>
  );
}

/**
 * When Telegram messages you (lib/telegram-presence: away = no keyboard or
 * mouse on this Mac for a while, or the screen locked), and whether each
 * conversation gets its own topic (lib/telegram-topics).
 */
function TelegramPrefs({ value, onSave }: { value: (key: string) => string | null; onSave: (key: string, value: string) => void }) {
  const t = useT("settings");
  const bot = useQuery({ queryKey: ["telegram-bot"], queryFn: getTelegramBot, staleTime: 60_000 });
  const mode = value("telegram_notify") ?? "away";
  const minutes = value("telegram_away_minutes") ?? "3";
  const [draftMinutes, setDraftMinutes] = useState<string | null>(null);
  const topicsAllowed = value("telegram_topics") !== "off";
  const modes = [
    ["away", t("telegramNotifyAway")],
    ["always", t("telegramNotifyAlways")],
    ["never", t("telegramNotifyNever")],
  ] as const;
  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-2xl border border-border bg-card/60 px-4 py-3.5">
        <div className="text-[12.5px] font-medium">{t("telegramNotifyTitle")}</div>
        <p className="text-[12px] text-muted-foreground">{t("telegramNotifyBody")}</p>
        <div className="flex flex-wrap gap-1.5">
          {modes.map(([id, label]) => (
            <Button
              key={id}
              size="sm"
              variant={mode === id ? "default" : "outline"}
              className="h-8 rounded-lg"
              onClick={() => mode !== id && onSave("telegram_notify", id)}
            >
              {label}
            </Button>
          ))}
        </div>
        {mode === "away" && (
          <form
            className="flex items-center gap-2 pt-1"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(draftMinutes);
              if (Number.isFinite(n) && n >= 1 && n <= 120) {
                onSave("telegram_away_minutes", String(Math.round(n)));
                setDraftMinutes(null);
              }
            }}
          >
            <input
              type="number"
              min={1}
              max={120}
              value={draftMinutes ?? minutes}
              onChange={(e) => setDraftMinutes(e.target.value)}
              onBlur={(e) => e.currentTarget.form?.requestSubmit()}
              className={`${field} w-20`}
            />
            <span className="text-[12px] text-muted-foreground">{t("telegramAwayMinutes")}</span>
          </form>
        )}
      </div>
      <div className="space-y-2 rounded-2xl border border-border bg-card/60 px-4 py-3.5">
        <div className="text-[12.5px] font-medium">{t("telegramTopicsTitle")}</div>
        <p className="text-[12px] text-muted-foreground">{bot.data?.topics && topicsAllowed ? t("telegramTopicsOn") : t("telegramTopicsOff")}</p>
        <label className="flex items-center gap-2 text-[12px]">
          <input type="checkbox" checked={topicsAllowed} onChange={(e) => onSave("telegram_topics", e.target.checked ? "on" : "off")} />
          {t("telegramTopicsUse")}
        </label>
      </div>
    </div>
  );
}

/**
 * "Link Telegram": one tap opens the bot with a one-use code; tapping Start
 * there saves that chat as the main one. We watch Settings until it shows up.
 */
function TelegramLink({ tokenSaved, chatValue }: { tokenSaved: boolean; chatValue: string | null }) {
  const t = useT("settings");
  const qc = useQueryClient();
  const { toast } = useToast();
  // The chat id shown in Settings when the link was opened: a different one means it worked.
  const [pending, setPending] = useState<{ base: string | null; url: string } | null>(null);
  const done = pending !== null && chatValue !== pending.base;
  const waiting = pending !== null && !done;

  useEffect(() => {
    if (!waiting) return;
    const poll = setInterval(() => qc.invalidateQueries({ queryKey: ["settings"] }), 3000);
    const stop = setTimeout(() => setPending(null), 10 * 60 * 1000);
    return () => {
      clearInterval(poll);
      clearTimeout(stop);
    };
  }, [waiting, qc]);

  useEffect(() => {
    if (done) toast({ title: t("telegramLinkDone") });
  }, [done, toast, t]);

  const link = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/telegram/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !body.url) throw new Error(body.error ?? t("telegramLinkFailed"));
      return body.url;
    },
    onSuccess: async (url) => {
      setPending({ base: chatValue, url });
      await openExternal(url);
    },
    onError: (err) => toast({ title: t("telegramLinkFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });

  return (
    <div className="space-y-2 rounded-2xl border border-border bg-card/60 px-4 py-3.5">
      <div className="text-[12.5px] font-medium">{t("telegramLinkTitle")}</div>
      <p className="text-[12px] text-muted-foreground">{waiting ? t("telegramLinkWaiting") : chatValue ? t("telegramLinkLinked") : t("telegramLinkBody")}</p>
      {!tokenSaved && <p className="text-[12px] text-muted-foreground">{t("telegramLinkNeedsToken")}</p>}
      {waiting && pending && (
        <div className="flex items-center gap-3">
          <QrCode value={pending.url} size={132} label={t("telegramLinkScan")} />
          <p className="text-[12px] text-muted-foreground">{t("telegramLinkScan")}</p>
        </div>
      )}
      <Button size="sm" className="h-8 rounded-lg" disabled={!tokenSaved || link.isPending} onClick={() => link.mutate()}>
        {(link.isPending || waiting) && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {chatValue && !waiting ? t("telegramLinkAnother") : t("telegramLinkButton")}
      </Button>
    </div>
  );
}
