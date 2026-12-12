"use client";

// Connect Apps (spec 35): the catalog of apps bots can use as tools. A list
// to browse — search, categories, what is connected — and, for one app, how
// to connect it: the steps to get a token, the fields, which bots may use it.
// Gmail and Google Calendar have their own setup (specs 34, 36) and show it here.

import { useState } from "react";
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
import { BRAND_PATHS } from "@/components/ui/brand-icon";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { GoogleAccounts } from "@/components/vault/google-accounts";
import { BotAccess } from "@/components/vault/vault-item-dialog";
import { useToast } from "@/hooks/use-toast";
import { APP_CONNECTORS, CONNECTOR_CATEGORIES, CONNECTORS, googleAppOf, type ConnectorCategory, type ConnectorDef } from "@/lib/connectors";
import { cn } from "@/lib/utils";
import {
  disconnectConnector,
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
  const connected = APP_CONNECTORS.filter((c) => statuses?.find((s) => s.id === c.id)?.connected);
  const q = query.trim().toLowerCase();
  const matches = (c: ConnectorDef) => !q || `${c.name} ${c.tagline} ${c.category}`.toLowerCase().includes(q);

  const sections: { title: string; items: ConnectorDef[] }[] =
    category === "Connected"
      ? [{ title: "Connected", items: connected.filter(matches) }]
      : category !== "All"
        ? [{ title: category, items: APP_CONNECTORS.filter((c) => c.category === category && matches(c)) }]
        : q
          ? [{ title: "Results", items: APP_CONNECTORS.filter(matches) }]
          : [
              ...(connected.length ? [{ title: "Connected", items: connected }] : []),
              ...CONNECTOR_CATEGORIES.map((cat) => ({ title: cat, items: APP_CONNECTORS.filter((c) => c.category === cat) })),
            ];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <div className="flex flex-1 items-center gap-2 rounded-full border border-border bg-card/60 px-3.5 py-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search apps"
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
            {connected.length} connected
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
            {c}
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
        <p className="py-8 text-center text-[12.5px] text-muted-foreground">No app matches “{query}”.</p>
      )}
    </div>
  );
}

function AppRow({ def, status, onOpen }: { def: ConnectorDef; status: ConnectorStatus | undefined; onOpen: () => void }) {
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
        <span className="shrink-0 px-3 text-[12.5px] font-medium text-emerald-500">Connected</span>
      ) : (
        <span className="shrink-0 rounded-full bg-accent px-4 py-1.5 text-[12.5px] font-medium group-hover:bg-accent/80">
          Connect
        </span>
      )}
    </button>
  );
}

function AppDetail({ def, status, onBack }: { def: ConnectorDef; status: ConnectorStatus | undefined; onBack: () => void }) {
  return (
    <div className="space-y-5">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground">
        <ChevronLeft className="h-3.5 w-3.5" />
        Connect Apps
      </button>
      <div className="flex items-center gap-3">
        <AppIcon id={def.id} size={48} />
        <div className="min-w-0 flex-1">
          <h3 className="text-[16px] font-semibold">{def.name}</h3>
          <p className="text-[12.5px] text-muted-foreground">{def.tagline}</p>
        </div>
        {status?.connected && <span className="text-[12.5px] font-medium text-emerald-500">Connected</span>}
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
    if (r.warning) toast({ title: "Saved, but ElevenLabs isn't ready", description: r.warning, variant: "destructive" });
    else if (r.calls && (r.calls.made || r.calls.removed)) {
      const parts = [r.calls.made && `${r.calls.made} voice agent${r.calls.made === 1 ? "" : "s"} made`, r.calls.removed && `${r.calls.removed} removed`];
      toast({ title: "ElevenLabs updated", description: `${parts.filter(Boolean).join(", ")}. Calls come from ${r.calls.from}.` });
    }
  };
  const save = useMutation({
    mutationFn: () => saveConnector(def.id, values, botIds),
    onSuccess: (r) => {
      refresh();
      toast({
        title: connected ? `${def.name} updated` : `${def.name} connected`,
        description: def.kind === "alert" ? (r.calls ? `Calls come from ${r.calls.from}.` : undefined) : "Bots get it on their next message.",
      });
      reportCalls(r);
      onSaved?.();
    },
    onError: (err) => toast({ title: "Not saved", description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
  const access = useMutation({
    mutationFn: (ids: string[] | null) => setConnectorBots(def.id, ids),
    onSuccess: (r) => {
      refresh();
      reportCalls(r);
    },
    onError: (err) => toast({ title: "Not saved", description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
  // Calls ring the user; WhatsApp messages them — once they gave their number.
  const testable = connected && (def.kind === "alert" || (def.id === "whatsapp" && Boolean(status?.values.notifyTo)));
  const test = useMutation({
    mutationFn: () => testConnector(def.id),
    onSuccess: (r) =>
      toast(
        def.kind === "alert"
          ? { title: "Calling you now", description: "ElevenLabs accepted the call." }
          : { title: "Message sent", description: `With the template ${r.template}: ${r.text}` },
      ),
    onError: (err) =>
      toast({
        title: def.kind === "alert" ? "The call didn't go out" : "The message didn't go out",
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
    onError: (err) => toast({ title: "Could not disconnect", description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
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
                    {s.label ?? "open"}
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
                <select className={field} value={String(values[f.key] ?? "")} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                  {f.optional && <option value="">{f.placeholder ?? "—"}</option>}
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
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
                placeholder={f.type === "secret" && status?.secretsSet.includes(f.key) ? "Saved — type to replace" : f.placeholder}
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
        label={def.kind === "alert" ? "Bots whose tasks call you" : undefined}
        onChange={(v) => {
          setBotIds(v);
          if (connected) access.mutate(v);
        }}
      />

      <div className="flex items-center justify-between gap-2 pt-1">
        {connected ? (
          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirm(true)}>
            <Trash2 className="h-3.5 w-3.5" />
            Disconnect
          </Button>
        ) : (
          <span className="text-[11.5px] text-muted-foreground">
            {def.kind === "alert"
              ? "Stored encrypted on this Mac. Only Nexus uses it: it makes a voice agent per chosen bot in your ElevenLabs and places the calls. Bots never see it."
              : "Stored encrypted on this Mac. It goes into the computers of the bots you allow, while they work — prefer read-only tokens."}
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
            {def.kind === "alert" ? "Test call" : "Send test message"}
          </Button>
        )}
        <Button size="sm" disabled={missing || save.isPending} onClick={() => save.mutate()}>
          {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {connected ? "Save" : "Connect"}
        </Button>
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Disconnect ${def.name}?`}
        description="Nexus forgets the token. Bots lose this app on their next message."
        confirmLabel="Disconnect"
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

/**
 * Calls (ElevenLabs): the voices of the account, read with the key just typed
 * (or the saved one), and ▶ to hear the chosen one say a line in the language.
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
  const usable = apiKey.trim().length > 10 || hasSavedKey;
  const voices = useQuery({
    queryKey: ["elevenlabs-voices", apiKey.trim() || "saved"],
    queryFn: () => listElevenVoices(apiKey.trim() || undefined),
    enabled: usable,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const [playing, setPlaying] = useState(false);
  const play = async () => {
    if (!value) return;
    setPlaying(true);
    try {
      const blob = await elevenVoiceSample(value, language, apiKey.trim() || undefined);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setPlaying(false);
      };
      await audio.play();
    } catch (err) {
      setPlaying(false);
      toast({ title: "Couldn't play the voice", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    }
  };
  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <select className={field} value={value} onChange={(e) => onChange(e.target.value)} disabled={!usable || voices.isLoading}>
          <option value="">{!usable ? "Paste the API key to see your voices" : voices.isLoading ? "Loading voices…" : (placeholder ?? "—")}</option>
          {/* A saved voice that the list doesn't have (yet): still shown. */}
          {value && !voices.data?.some((v) => v.id === value) && <option value={value}>{value}</option>}
          {voices.data?.map((v) => (
            <option key={v.id} value={v.id}>
              {v.description ? `${v.name} — ${v.description}` : v.name}
            </option>
          ))}
        </select>
        <Button type="button" size="sm" variant="secondary" disabled={!value || playing} onClick={() => void play()} title="Hear this voice">
          {playing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
        </Button>
      </div>
      {voices.error && <span className="block text-[12px] text-destructive">{voices.error instanceof Error ? voices.error.message : "Couldn't read the voices"}</span>}
    </div>
  );
}

/** Connect Apps as a dialog (the bots view). */
export function ConnectAppsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[880px]">
        <DialogTitle className="px-8 pt-7 pb-4 text-[19px] font-semibold">Connect Apps</DialogTitle>
        <ConnectApps className="max-h-[72vh] overflow-y-auto px-8 pb-8" />
      </DialogContent>
    </Dialog>
  );
}
