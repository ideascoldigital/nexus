"use client";

// Connect Apps (spec 35): the catalog of apps bots can use as tools. A list
// to browse — search, categories, what is connected — and, for one app, how
// to connect it: the steps to get a token, the fields, which bots may use it.
// Gmail and Google Calendar have their own setup (specs 34, 36) and show it here.

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, PhoneCall, Play, Search, Send, Trash2 } from "lucide-react";
import {
  siAirtable,
  siAnthropic,
  siBitbucket,
  siBrave,
  siCivo,
  siClaude,
  siClickup,
  siGithub,
  siGitlab,
  siGooglegemini,
  siLmstudio,
  siOllama,
  siOpenrouter,
  siTailscale,
  siX,
  siGmail,
  siGooglecalendar,
  siGoogledrive,
  siGooglesheets,
  siHubspot,
  siMongodb,
  siNotion,
  siPostgresql,
  siStripe,
  siSupabase,
  siTelegram,
  siWhatsapp,
  siElevenlabs,
} from "simple-icons";

import { Button } from "@/components/ui/button";
import { SimpleSelect } from "@/components/ui/simple-select";
import { BRAND_PATHS } from "@/components/ui/brand-icon";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { GoogleAccounts } from "@/components/vault/google-accounts";
import { BotAccess } from "@/components/vault/vault-item-dialog";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Key } from "@/i18n/translate";
import { voiceAccents } from "@/lib/elevenlabs-calls";
import { APP_CONNECTORS, CONNECTOR_CATEGORIES, CONNECTORS, googleAppOf, type ConnectorCategory, type ConnectorDef } from "@/lib/connectors";
import { cn } from "@/lib/utils";
import {
  disconnectConnector,
  addElevenVoice,
  elevenVoiceSample,
  listConnectors,
  listElevenVoices,
  saveConnector,
  setConnectorBots,
  testConnector,
  type ConnectorStatus,
  type SaveResult,
} from "@/services/connectors";
import { openExternal } from "@/services/updates";

const ICONS: Record<string, { path: string; hex: string }> = {
  gmail: siGmail,
  "google-calendar": siGooglecalendar,
  "google-drive": siGoogledrive,
  "google-sheets": siGooglesheets,
  whatsapp: siWhatsapp,
  "elevenlabs-calls": siElevenlabs,
  slack: { path: BRAND_PATHS.slack, hex: "4A154B" },
  telegram: siTelegram,
  gitlab: siGitlab,
  clickup: siClickup,
  claude: siClaude,
  "anthropic-key": siAnthropic,
  openrouter: siOpenrouter,
  google: siGooglegemini,
  "xai-llm": siX,
  ollama: siOllama,
  lmstudio: siLmstudio,
  civo: siCivo,
  tailscale: siTailscale,
  bitbucket: siBitbucket,
  notion: siNotion,
  airtable: siAirtable,
  github: siGithub,
  mongodb: siMongodb,
  postgres: siPostgresql,
  supabase: siSupabase,
  hubspot: siHubspot,
  stripe: siStripe,
  "brave-search": siBrave,
};

export function AppIcon({ id, size = 40 }: { id: string; size?: number }) {
  const icon = ICONS[id];
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-[10px] bg-white shadow-sm ring-1 ring-black/5"
      style={{ width: size, height: size }}
    >
      {icon ? (
        <svg viewBox="0 0 24 24" style={{ width: size * 0.55, height: size * 0.55 }} fill={`#${icon.hex}`} aria-hidden>
          <path d={icon.path} />
        </svg>
      ) : (
        <span className="text-[13px] font-semibold text-neutral-700">{id.charAt(0).toUpperCase()}</span>
      )}
    </span>
  );
}

const CATEGORY_KEYS: Record<ConnectorCategory, Key<"settings">> = {
  Communication: "connectAppsCategoryCommunication",
  Productivity: "connectAppsCategoryProductivity",
  Developer: "connectAppsCategoryDeveloper",
  Data: "connectAppsCategoryData",
  Sales: "connectAppsCategorySales",
  Payments: "connectAppsCategoryPayments",
  Search: "connectAppsCategorySearch",
};

const field =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring";

/** The catalog, then one app. `className` sizes the scrolling area. */
export function ConnectApps({ className }: { className?: string }) {
  const { data: statuses } = useQuery({ queryKey: ["connectors"], queryFn: listConnectors });
  const [openId, setOpenId] = useState<string | null>(null);
  const status = (id: string) => statuses?.find((s) => s.id === id);
  const open = openId ? CONNECTORS.find((c) => c.id === openId) : undefined;

  if (open) {
    return (
      <div className={className}>
        <AppDetail def={open} status={status(open.id)} onBack={() => setOpenId(null)} />
      </div>
    );
  }
  return (
    <div className={className}>
      <Catalog statuses={statuses} onOpen={setOpenId} />
    </div>
  );
}

function Catalog({ statuses, onOpen }: { statuses: ConnectorStatus[] | undefined; onOpen: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ConnectorCategory | "All" | "Connected">("All");
  const t = useT("settings");
  const label = (c: ConnectorCategory | "All" | "Connected") =>
    c === "All" ? t("connectAppsAll") : c === "Connected" ? t("connectAppsConnected") : t(CATEGORY_KEYS[c]);
  const connected = APP_CONNECTORS.filter((c) => statuses?.find((s) => s.id === c.id)?.connected);
  const q = query.trim().toLowerCase();
  const matches = (c: ConnectorDef) => !q || `${c.name} ${c.tagline} ${c.category}`.toLowerCase().includes(q);

  const sections: { title: string; items: ConnectorDef[] }[] =
    category === "Connected"
      ? [{ title: t("connectAppsConnected"), items: connected.filter(matches) }]
      : category !== "All"
        ? [{ title: label(category), items: APP_CONNECTORS.filter((c) => c.category === category && matches(c)) }]
        : q
          ? [{ title: t("connectAppsResults"), items: APP_CONNECTORS.filter(matches) }]
          : [
              ...(connected.length ? [{ title: t("connectAppsConnected"), items: connected }] : []),
              ...CONNECTOR_CATEGORIES.map((cat) => ({ title: label(cat), items: APP_CONNECTORS.filter((c) => c.category === cat) })),
            ];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <div className="flex flex-1 items-center gap-2 rounded-full border border-border bg-card/60 px-3.5 py-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("connectAppsSearch")}
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          />
        </div>
        {connected.length > 0 && (
          <button
            type="button"
            onClick={() => setCategory(category === "Connected" ? "All" : "Connected")}
            className="flex shrink-0 items-center gap-2 rounded-full px-2 py-1 text-[12.5px] text-muted-foreground hover:text-foreground"
          >
            <span className="flex -space-x-1.5">
              {connected.slice(0, 4).map((c) => (
                <AppIcon key={c.id} id={c.id} size={20} />
              ))}
            </span>
            {t("connectAppsConnectedCount", { count: connected.length })}
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(["All", ...CONNECTOR_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCategory(c)}
            className={cn(
              "rounded-full px-3 py-1 text-[12.5px] transition-colors",
              category === c ? "bg-foreground text-background" : "bg-accent text-muted-foreground hover:text-foreground",
            )}
          >
            {label(c)}
          </button>
        ))}
      </div>

      {sections
        .filter((s) => s.items.length)
        .map((s) => (
          <section key={s.title} className="space-y-1">
            <h3 className="px-1 text-[13.5px] font-medium">{s.title}</h3>
            <div className="grid gap-x-6 sm:grid-cols-2">
              {s.items.map((c) => (
                <AppRow key={c.id} def={c} status={statuses?.find((x) => x.id === c.id)} onOpen={() => onOpen(c.id)} />
              ))}
            </div>
          </section>
        ))}
      {sections.every((s) => !s.items.length) && (
        <p className="py-8 text-center text-[12.5px] text-muted-foreground">{t("connectAppsNoMatch", { query })}</p>
      )}
    </div>
  );
}

function AppRow({ def, status, onOpen }: { def: ConnectorDef; status: ConnectorStatus | undefined; onOpen: () => void }) {
  const t = useT("settings");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left transition-colors hover:bg-accent/50"
    >
      <AppIcon id={def.id} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">{def.name}</span>
        <span className="block truncate text-[12px] text-muted-foreground">{def.tagline}</span>
      </span>
      {status?.connected ? (
        <span className="shrink-0 px-3 text-[12.5px] font-medium text-emerald-500">{t("connectAppsConnected")}</span>
      ) : (
        <span className="shrink-0 rounded-full bg-accent px-4 py-1.5 text-[12.5px] font-medium group-hover:bg-accent/80">
          {t("connectAppsConnect")}
        </span>
      )}
    </button>
  );
}

function AppDetail({ def, status, onBack }: { def: ConnectorDef; status: ConnectorStatus | undefined; onBack: () => void }) {
  const t = useT("settings");
  return (
    <div className="space-y-5">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground">
        <ChevronLeft className="h-3.5 w-3.5" />
        {t("connectAppsTitle")}
      </button>
      <div className="flex items-center gap-3">
        <AppIcon id={def.id} size={48} />
        <div className="min-w-0 flex-1">
          <h3 className="text-[16px] font-semibold">{def.name}</h3>
          <p className="text-[12.5px] text-muted-foreground">{def.tagline}</p>
        </div>
        {status?.connected && <span className="text-[12.5px] font-medium text-emerald-500">{t("connectAppsConnected")}</span>}
      </div>
      {def.kind === "native" ? (
        <GoogleAccounts app={googleAppOf(def.id) ?? "gmail"} />
      ) : (
        <McpSetup key={status?.updatedAt ?? "new"} def={def} status={status} onDisconnected={onBack} />
      )}
    </div>
  );
}

/**
 * One app's connect form: the steps, the fields, which bots may use it. Also
 * shown inside a bot's chat (the connect-app card), where it starts with just
 * that bot allowed and tells the chat once it is saved.
 */
export function McpSetup({
  def,
  status,
  onDisconnected,
  defaultBotIds = null,
  onSaved,
}: {
  def: ConnectorDef;
  status: ConnectorStatus | undefined;
  onDisconnected?: () => void;
  /** Who may use it when it is not connected yet; null = every bot. */
  defaultBotIds?: string[] | null;
  onSaved?: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const t = useT("settings");
  const tc = useT("common");
  const connected = status?.connected ?? false;
  const [values, setValues] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(
      def.fields.map((f) => [
        f.key,
        f.type === "toggle" ? (status?.values[f.key] ?? String(f.defaultOn ?? false)) === "true" : (status?.values[f.key] ?? ""),
      ]),
    ),
  );
  const [botIds, setBotIds] = useState<string[] | null>(connected ? (status?.botIds ?? null) : defaultBotIds);
  const [confirm, setConfirm] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["connectors"] });

  // Calls: what Nexus did in ElevenLabs (agents made, the number it calls from), or what stopped it.
  const reportCalls = (r: SaveResult) => {
    if (r.warning) toast({ title: t("connectAppsElevenNotReady"), description: r.warning, variant: "destructive" });
    else if (r.calls && (r.calls.made || r.calls.removed)) {
      const parts = [
        r.calls.made && t("connectAppsCallsMade", { count: r.calls.made }),
        r.calls.removed && t("connectAppsCallsRemoved", { count: r.calls.removed }),
      ];
      toast({
        title: t("connectAppsElevenUpdated"),
        description: t("connectAppsCallsSummary", { changes: parts.filter(Boolean).join(", "), from: r.calls.from }),
      });
    }
  };
  const save = useMutation({
    mutationFn: () => saveConnector(def.id, values, botIds),
    onSuccess: (r) => {
      refresh();
      toast({
        title: connected ? t("connectAppsUpdated", { name: def.name }) : t("connectAppsConnectedName", { name: def.name }),
        description:
          def.kind === "alert"
            ? r.calls
              ? t("connectAppsCallsFrom", { from: r.calls.from })
              : undefined
            : t("connectAppsNextMessage"),
      });
      reportCalls(r);
      onSaved?.();
    },
    onError: (err) => toast({ title: t("connectAppsNotSaved"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
  const access = useMutation({
    mutationFn: (ids: string[] | null) => setConnectorBots(def.id, ids),
    onSuccess: (r) => {
      refresh();
      reportCalls(r);
    },
    onError: (err) => toast({ title: t("connectAppsNotSaved"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
  // Calls ring the user; WhatsApp messages them — once they gave their number.
  const testable = connected && (def.kind === "alert" || (def.id === "whatsapp" && Boolean(status?.values.notifyTo)));
  const test = useMutation({
    mutationFn: () => testConnector(def.id),
    onSuccess: (r) =>
      toast(
        def.kind === "alert"
          ? { title: t("connectAppsCallingYou"), description: t("connectAppsCallAccepted") }
          : { title: t("connectAppsMessageSent"), description: t("connectAppsMessageSentWith", { template: r.template ?? "", text: r.text ?? "" }) },
      ),
    onError: (err) =>
      toast({
        title: def.kind === "alert" ? t("connectAppsCallFailed") : t("connectAppsMessageFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });
  const remove = useMutation({
    mutationFn: () => disconnectConnector(def.id),
    onSuccess: () => {
      refresh();
      onDisconnected?.();
    },
    onError: (err) => toast({ title: t("connectAppsDisconnectFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });

  const missing = def.fields.some(
    (f) => f.type !== "toggle" && !f.optional && !String(values[f.key] ?? "").trim() && !(f.type === "secret" && status?.secretsSet.includes(f.key)),
  );

  return (
    <div className="space-y-4">
      {def.steps && (
        <ol className="list-decimal space-y-1.5 rounded-2xl border border-border bg-card/60 py-3.5 pr-4 pl-9 text-[12.5px] text-muted-foreground">
          {def.steps.map((s, i) => (
            <li key={i}>
              {s.text}
              {s.url && (
                <>
                  {" — "}
                  <button
                    type="button"
                    onClick={() => void openExternal(s.url!)}
                    className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
                  >
                    {s.label ?? t("connectAppsStepOpen")}
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </>
              )}
            </li>
          ))}
        </ol>
      )}

      <div className="space-y-3">
        {def.fields.map((f) =>
          f.type === "select" ? (
            <label key={f.key} className="block space-y-1">
              <span className="block text-[12.5px] font-medium">{f.label}</span>
              {f.optionsFrom === "elevenlabs-voices" ? (
                <VoiceSelect
                  value={String(values[f.key] ?? "")}
                  onChange={(v) => setValues({ ...values, [f.key]: v })}
                  apiKey={String(values.apiKey ?? "")}
                  hasSavedKey={Boolean(status?.secretsSet.includes("apiKey"))}
                  language={String(values.language || "es")}
                  placeholder={f.placeholder}
                />
              ) : (
                <SimpleSelect
                  // Nothing saved yet: the first choice is the default (Español for the calls).
                  value={String(values[f.key] || f.options?.[0]?.value || "")}
                  onChange={(v) => setValues({ ...values, [f.key]: v })}
                  options={f.options ?? []}
                  placeholder={f.placeholder}
                />
              )}
              {f.help && <span className="block text-[12px] text-muted-foreground">{f.help}</span>}
            </label>
          ) : f.type === "toggle" ? (
            <label key={f.key} className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={values[f.key] === true}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.checked })}
                className="mt-0.5"
              />
              <span>
                <span className="block text-[12.5px] font-medium">{f.label}</span>
                {f.help && <span className="block text-[12px] text-muted-foreground">{f.help}</span>}
              </span>
            </label>
          ) : (
            <label key={f.key} className="block space-y-1">
              <span className="block text-[12.5px] font-medium">{f.label}</span>
              <input
                className={field}
                type={f.type === "secret" ? "password" : "text"}
                value={String(values[f.key] ?? "")}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                placeholder={f.type === "secret" && status?.secretsSet.includes(f.key) ? t("connectAppsSecretSaved") : f.placeholder}
                spellCheck={false}
                autoComplete="off"
              />
              {f.help && <span className="block text-[12px] text-muted-foreground">{f.help}</span>}
            </label>
          ),
        )}
      </div>

      <BotAccess
        value={botIds}
        label={def.kind === "alert" ? t("connectAppsCallBots") : undefined}
        onChange={(v) => {
          setBotIds(v);
          if (connected) access.mutate(v);
        }}
      />

      <div className="flex items-center justify-between gap-2 pt-1">
        {connected ? (
          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirm(true)}>
            <Trash2 className="h-3.5 w-3.5" />
            {t("connectAppsDisconnect")}
          </Button>
        ) : (
          <span className="text-[11.5px] text-muted-foreground">
            {def.kind === "alert"
              ? t("connectAppsStoredAlert")
              : t("connectAppsStoredMcp")}
          </span>
        )}
        {testable && (
          <Button size="sm" variant="secondary" className="ml-auto" disabled={test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : def.kind === "alert" ? (
              <PhoneCall className="h-3.5 w-3.5" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {def.kind === "alert" ? t("connectAppsTestCall") : t("connectAppsTestMessage")}
          </Button>
        )}
        <Button size="sm" disabled={missing || save.isPending} onClick={() => save.mutate()}>
          {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {connected ? tc("save") : t("connectAppsConnect")}
        </Button>
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("connectAppsDisconnectTitle", { name: def.name })}
        description={t("connectAppsDisconnectDescription")}
        confirmLabel={t("connectAppsDisconnect")}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

/**
 * Calls (ElevenLabs): the voices for the chosen language — the account's own,
 * then ElevenLabs' public library in that language — with an accent filter
 * (Colombian, Mexican…) and ▶ to hear one. Picking a library voice adds it to
 * the user's ElevenLabs voices, so the agents can speak with it.
 */
function VoiceSelect({
  value,
  onChange,
  apiKey,
  hasSavedKey,
  language,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  apiKey: string;
  hasSavedKey: boolean;
  language: string;
  placeholder?: string;
}) {
  const { toast } = useToast();
  const t = useT("settings");
  const qc = useQueryClient();
  const key = apiKey.trim();
  const usable = key.length > 10 || hasSavedKey;
  const voices = useQuery({
    queryKey: ["elevenlabs-voices", key || "saved", language],
    queryFn: () => listElevenVoices(language, key || undefined),
    enabled: usable,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const all = useMemo(() => [...(voices.data?.mine ?? []), ...(voices.data?.library ?? [])], [voices.data]);
  const accents = useMemo(() => voiceAccents(all), [all]);
  const [accent, setAccent] = useState("");
  const shown = accent ? all.filter((v) => v.accent === accent) : all;
  const [playing, setPlaying] = useState(false);
  const [adding, setAdding] = useState(false);
  const picked = all.find((v) => v.id === value);

  const pick = async (id: string) => {
    const v = all.find((x) => x.id === id);
    if (!v?.ownerId) return onChange(id);
    // A library voice: it has to be in the account before an agent can use it.
    setAdding(true);
    try {
      const added = await addElevenVoice({ ownerId: v.ownerId, voiceId: v.id, name: v.name }, key || undefined);
      onChange(added);
      await qc.invalidateQueries({ queryKey: ["elevenlabs-voices"] });
      toast({ title: t("connectAppsVoiceAdded", { name: v.name }) });
    } catch (err) {
      toast({ title: t("connectAppsVoiceAddFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setAdding(false);
    }
  };
  const play = async () => {
    if (!value) return;
    setPlaying(true);
    let url: string | null = null;
    try {
      // Library voices bring their own sample; the account's speak a line in the language.
      const blob = picked?.previewUrl ? null : await elevenVoiceSample(value, language, key || undefined);
      url = blob ? URL.createObjectURL(blob) : picked!.previewUrl!;
      const audio = new Audio(url);
      audio.onended = () => {
        if (blob) URL.revokeObjectURL(url!);
        setPlaying(false);
      };
      await audio.play();
    } catch (err) {
      setPlaying(false);
      toast({ title: t("connectAppsVoicePlayFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    }
  };
  const empty = !usable ? t("connectAppsVoicesNeedKey") : voices.isLoading ? t("connectAppsVoicesLoading") : (placeholder ?? "—");
  return (
    <div className="space-y-1.5">
      {accents.length > 1 && (
        <SimpleSelect
          size="sm"
          className="w-auto min-w-48"
          aria-label={t("connectAppsAccent")}
          value={accent}
          onChange={setAccent}
          emptyLabel={t("connectAppsEveryAccent", { count: all.length })}
          options={accents.map((a) => ({ value: a, label: `${a[0]!.toUpperCase()}${a.slice(1)} (${all.filter((v) => v.accent === a).length})` }))}
        />
      )}
      <div className="flex gap-2">
        <SimpleSelect
          value={value}
          onChange={(v) => void pick(v)}
          disabled={!usable || voices.isLoading || adding}
          emptyLabel={adding ? t("connectAppsVoiceAdding") : empty}
          options={[
            // A saved voice that the list doesn't have (another language): still shown.
            ...(value && !all.some((v) => v.id === value) ? [{ value, label: value }] : []),
            ...shown.map((v) => ({ value: v.id, label: v.name, description: v.description || undefined })),
          ]}
        />
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-9 w-9 shrink-0"
          disabled={!value || playing || adding}
          onClick={() => void play()}
          title={t("connectAppsHearVoice")}
        >
          {playing || adding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
        </Button>
      </div>
      {voices.error && <span className="block text-[12px] text-destructive">{voices.error instanceof Error ? voices.error.message : t("connectAppsVoicesFailed")}</span>}
    </div>
  );
}

/** Connect Apps as a dialog (the bots view). */
export function ConnectAppsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT("settings");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[880px]">
        <DialogTitle className="px-8 pt-7 pb-4 text-[19px] font-semibold">{t("connectAppsTitle")}</DialogTitle>
        <ConnectApps className="max-h-[72vh] overflow-y-auto px-8 pb-8" />
      </DialogContent>
    </Dialog>
  );
}
