"use client";

// The bot's side panel: its face and name, then Activity (what it is doing,
// its computer) and Settings (job, standing instructions, model, idle time).

import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Clock,
  KeyRound,
  Loader2,
  MonitorPlay,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";

import { BotAvatar } from "@/components/bots/bot-avatar";
import { TeamSheet } from "@/components/bots/team-sheet";
import { getTeams } from "@/services/teams-api";
import { ComputerCard, computerState } from "@/components/bots/bot-computer";
import { RoutineDialog } from "@/components/bots/bot-routine-dialog";
import { Button } from "@/components/ui/button";
import { DockerEndpointPicker } from "@/components/projects/docker-endpoint-picker";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ResizeHandle } from "@/components/ui/resize-handle";
import { useToast } from "@/hooks/use-toast";
import { BotCalls } from "@/components/bots/bot-call-rules";
import { TelegramPlace } from "@/components/bots/telegram-place";
import { TeamMembership } from "@/components/bots/team-membership";
import { useT } from "@/i18n/provider";
import { isSetupChat } from "@/lib/bot-groups";
import { PANEL_DEFAULT_WIDTH, clampPanelWidth } from "@/lib/bot-layout";
import { parseBotMcpJson } from "@/lib/bot-mcp";
import { promptLabel } from "@/lib/bot-routines";
import { BOT_COLORS, BOT_SHAPES } from "@/lib/bot-shapes";
import { cn } from "@/lib/utils";
import {
  deleteBot,
  getBotMcpServers,
  signInBotMcp,
  updateBot,
  updateBotRoutine,
  type BotFeed,
  type BotInput,
  type BotListItem,
  type BotMcpServerStatus,
  type BotRoutine,
} from "@/services/bots";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="px-1 text-[12px] text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function BotPanel({
  bot,
  feed,
  fill = false,
  width,
  onWidth,
  screenAnchored,
  onShowScreen,
  onClose,
  onOpenComputer,
  onOpenBot,
  onDeleted,
}: {
  bot: BotListItem;
  feed: BotFeed | undefined;
  /** The whole width it is given (a phone's sheet): no set width, no resize handle. */
  fill?: boolean;
  /** In CSS pixels: the panel widens when it holds the bot's screen. */
  width: number;
  onWidth: (px: number) => void;
  /** The screen is kept here, under the details. */
  screenAnchored: boolean;
  /**
   * Set when the screen is anchored to the right: this panel is the other face
   * of that column, so it can hand it back instead of only closing.
   */
  onShowScreen?: () => void;
  onClose: () => void;
  /** Show the big screen; with `true`, take control of it at the same time. */
  onOpenComputer: (takeControl?: boolean) => void;
  /** Open another bot in the inbox, for the team sheet's links. */
  onOpenBot: (botId: string) => void;
  onDeleted: () => void;
}) {
  const t = useT("bots");
  const tc = useT("common");
  const [tab, setTab] = useState<"activity" | "settings">("activity");
  // The team's detail sheet (spec 43), opened from the chip under the name.
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const { data: teams } = useQuery({
    queryKey: ["teams"],
    queryFn: getTeams,
    staleTime: 60_000,
    enabled: Boolean(bot.teamId),
  });
  const teamName = teams?.find((s) => s.id === bot.teamId)?.name ?? null;
  const running = feed?.runs.find((r) => r.status === "running") ?? null;
  const queued = feed?.runs.filter((r) => r.status === "queued") ?? [];
  const asleep = computerState(feed) === "asleep";

  return (
    <aside
      style={fill ? undefined : { width }}
      className={cn(
        "relative flex shrink-0 flex-col overflow-y-auto bg-background",
        fill ? "w-full pb-[env(safe-area-inset-bottom)]" : "border-l border-border",
      )}
    >
      {!fill && (
        <ResizeHandle
          side="left"
          label={t("panelResize")}
          onResize={(x) => onWidth(clampPanelWidth(window.innerWidth - x))}
          onReset={() => onWidth(PANEL_DEFAULT_WIDTH)}
        />
      )}
      <TeamSheet
        teamId={sheetFor}
        onClose={() => setSheetFor(null)}
        // Where you sign a browser channel in is a bot's own screen, so the link
        // goes to the screen when it is this bot, and to the bot when it is not.
        onPickBot={(id) => {
          setSheetFor(null);
          if (id === bot.id) onOpenComputer();
          else onOpenBot(id);
        }}
      />
      <div data-tauri-drag-region className="titlebar-only absolute inset-x-0 top-0 h-10" />
      <div className="absolute top-3 right-3 flex items-center gap-1">
        {onShowScreen && (
          <Button
            size="sm"
            variant="ghost"
            className="rounded-full px-2.5 text-[12px]"
            onClick={onShowScreen}
            title={t("panelBackToScreen")}
          >
            <MonitorPlay className="h-3.5 w-3.5" />
            {t("panelScreen")}
          </Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          className="rounded-full"
          onClick={onClose}
          aria-label={t("panelClose")}
          title={t("panelClose")}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex flex-col items-center gap-3 px-6 pt-10 pb-4 text-center">
        <BotAvatar shape={bot.shape} color={bot.color} size={76} sleeping={asleep} />
        <div className="space-y-0.5">
          <h2 className="text-[16px] font-medium">{bot.name}</h2>
          {bot.role && <p className="text-[12px] text-muted-foreground">{bot.role}</p>}
        </div>
        {/* Where the shared settings live (spec 43). Only a bot that came from a
            team has one, so most panels show nothing here. */}
        {bot.teamId && (
          <button
            type="button"
            onClick={() => setSheetFor(bot.teamId)}
            className="rounded-full bg-card px-2.5 py-1 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {t("panelFromTeam", { team: teamName ?? "…" })}
          </button>
        )}
        <div className="flex gap-1">
          {(["activity", "settings"] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                "rounded-full px-2.5 py-1 text-[12.5px] capitalize transition-colors",
                tab === id ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {id === "activity" ? t("panelTabActivity") : tc("settings")}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-5 px-4 pb-6">
        {tab === "activity" ? (
          <>
            <Section title={t("panelNow")}>
              <div className="rounded-xl border border-border bg-card/60 px-3 py-2.5 text-[13px]">
                {running ? (
                  <>
                    <div className="line-clamp-2">{promptLabel(running.prompt)}</div>
                    <div className="mt-0.5 text-[11.5px] text-sky-400">
                      {running.steps.length ? t("panelWorkingSteps", { count: running.steps.length }) : t("panelWorking")}
                    </div>
                  </>
                ) : (
                  <span className="text-muted-foreground">{t("panelNothingInProgress")}</span>
                )}
                {queued.length > 0 && (
                  <div className="mt-1 text-[11.5px] text-muted-foreground">
                    {t("panelMoreQueued", { count: queued.length })}
                  </div>
                )}
              </div>
            </Section>
            <Routines bot={bot} routines={feed?.routines ?? []} />
            <Section title={t("panelComputer")}>
              <ComputerCard bot={bot} feed={feed} anchored={screenAnchored} onOpen={onOpenComputer} />
            </Section>
          </>
        ) : (
          <BotSettings key={bot.id} bot={bot} onDeleted={onDeleted} />
        )}
      </div>
    </aside>
  );
}

const HIDE_SUGGESTION_KEY = "nexux:bots-hide-routine-suggestion";

function readHidden(): string[] {
  try {
    return JSON.parse(window.localStorage.getItem(HIDE_SUGGESTION_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

/** "Upcoming": the bot's routines with an on/off switch; a suggestion when it has none. */
function Routines({ bot, routines }: { bot: BotListItem; routines: BotRoutine[] }) {
  const t = useT("bots");
  const tc = useT("common");
  const qc = useQueryClient();
  const [editing, setEditing] = useState<BotRoutine | "new" | null>(null);
  const [hidden, setHidden] = useState(() => (typeof window === "undefined" ? [] : readHidden()));
  const toggle = useMutation({
    mutationFn: (r: BotRoutine) => updateBotRoutine(bot.id, r.id, { enabled: !r.enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["bot-feed", bot.id] }),
  });

  const dialog = (
    <RoutineDialog
      open={editing !== null}
      onOpenChange={(o) => !o && setEditing(null)}
      bot={bot}
      routine={editing === "new" ? null : editing}
    />
  );

  if (routines.length === 0) {
    if (hidden.includes(bot.id)) return dialog;
    return (
      <>
        <section className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-[12px] text-muted-foreground">{t("panelSuggested")}</h3>
            <button
              type="button"
              className="text-[11.5px] text-muted-foreground hover:text-foreground"
              onClick={() => {
                const next = [...hidden, bot.id];
                setHidden(next);
                try {
                  window.localStorage.setItem(HIDE_SUGGESTION_KEY, JSON.stringify(next));
                } catch {
                  // storage blocked: hidden for this visit only
                }
              }}
            >
              {tc("hide")}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="flex w-full items-center gap-2.5 rounded-xl border border-border bg-card/60 px-3 py-2.5 text-left text-[13px] transition-colors hover:bg-card"
          >
            <Clock className="h-4 w-4 text-muted-foreground" />
            <span className="flex-1">{t("routineCreateTitle")}</span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </button>
        </section>
        {dialog}
      </>
    );
  }

  return (
    <>
      <Section title={t("panelUpcoming")}>
        <div className="space-y-2">
          {routines.map((r) => (
            <div
              key={r.id}
              className="flex items-center gap-2.5 rounded-xl border border-border bg-card/60 px-3 py-2.5 transition-colors hover:bg-card"
            >
              <button type="button" onClick={() => setEditing(r)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                  <span className={cn("block truncate text-[13px]", !r.enabled && "text-muted-foreground")}>{r.name}</span>
                  <span className="block truncate text-[11.5px] text-muted-foreground">
                    {r.enabled ? r.label : t("panelPaused", { when: r.label })}
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={r.enabled}
                aria-label={r.enabled ? t("panelPauseRoutine", { name: r.name }) : t("panelResumeRoutine", { name: r.name })}
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(r)}
                className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                style={{ background: r.enabled ? bot.color : "var(--input)" }}
              >
                <span
                  className={cn(
                    "absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-[left]",
                    r.enabled ? "left-[18px]" : "left-0.5",
                  )}
                />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="px-1 text-[12px] text-muted-foreground hover:text-foreground"
          >
            {t("panelNewRoutine")}
          </button>
        </div>
      </Section>
      {dialog}
    </>
  );
}

function BotSettings({ bot, onDeleted }: { bot: BotListItem; onDeleted: () => void }) {
  const t = useT("bots");
  const tt = useT("teams");
  const tc = useT("common");
  const { toast } = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState<BotInput>({
    name: bot.name,
    role: bot.role ?? "",
    instructions: bot.instructions,
    color: bot.color,
    shape: bot.shape,
    model: bot.model ?? "",
    idleMinutes: bot.idleMinutes,
    dockerEndpointId: bot.dockerEndpointId ?? null,
  });
  // MCP servers edit as raw JSON (the native mcpServers shape), checked on save.
  const [mcpJson, setMcpJson] = useState(() =>
    bot.mcpServers && Object.keys(bot.mcpServers).length ? JSON.stringify(bot.mcpServers, null, 2) : "",
  );
  const mcp = parseBotMcpJson(mcpJson);

  const done = () => {
    qc.invalidateQueries({ queryKey: ["bots"] });
    qc.invalidateQueries({ queryKey: ["bot-feed", bot.id] });
  };
  const save = useMutation({
    mutationFn: () =>
      updateBot(bot.id, {
        ...form,
        name: form.name.trim(),
        role: form.role?.trim() || null,
        model: form.model?.trim() || null,
        mcpServers: mcp.ok ? mcp.servers : undefined,
      }),
    onSuccess: () => {
      done();
      toast({ title: t("panelSaved") });
    },
    onError: (err) =>
      toast({ title: t("callsSaveFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: () => deleteBot(bot.id),
    onSuccess: () => {
      onDeleted();
      qc.invalidateQueries({ queryKey: ["bots"] });
    },
    onError: (err) =>
      toast({ title: t("panelDeleteFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
  const [confirmDelete, setConfirmDelete] = useState(false);

  const field =
    "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring";

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!mcp.ok) {
          toast({ title: t("panelCheckMcp"), description: mcp.error, variant: "destructive" });
          return;
        }
        if (form.name.trim()) save.mutate();
      }}
    >
      <Section title={tc("name")}>
        <input className={field} value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </Section>
      <Section title={t("panelJob")}>
        <input
          className={field}
          value={form.role ?? ""}
          placeholder={t("panelJobPlaceholder")}
          onChange={(e) => setForm({ ...form, role: e.target.value })}
        />
      </Section>
      <Section title={t("panelInstructions")}>
        <textarea
          className={cn(field, "min-h-28 resize-y")}
          value={form.instructions}
          placeholder={t("panelInstructionsPlaceholder")}
          onChange={(e) => setForm({ ...form, instructions: e.target.value })}
        />
      </Section>
      <Section title={t("panelMcpTitle")}>
        <textarea
          className={cn(field, "min-h-24 resize-y font-mono text-[12px] leading-5", !mcp.ok && "border-destructive")}
          value={mcpJson}
          spellCheck={false}
          placeholder={`{\n  "context7": { "command": "npx", "args": ["-y", "@upstash/context7-mcp"] },\n  "my-api": { "type": "http", "url": "https://mcp.example.com/mcp", "headers": { "Authorization": "Bearer {{secret:my-api-token}}" } }\n}`}
          onChange={(e) => setMcpJson(e.target.value)}
        />
        <p className={cn("px-1 text-[11.5px]", mcp.ok ? "text-muted-foreground" : "text-destructive")}>
          {mcp.ok
            ? t("panelMcpHint", { secret: "{{secret:name}}" })
            : mcp.error}
        </p>
        <McpServers bot={bot} />
      </Section>
      <Section title={t("panelLook")}>
        <div className="space-y-3 rounded-xl border border-border bg-card/60 p-3">
          <div className="flex flex-wrap gap-1.5">
            {BOT_SHAPES.map((s) => (
              <button
                key={s}
                type="button"
                aria-label={t("newBotShape", { shape: s })}
                onClick={() => setForm({ ...form, shape: s })}
                className={cn("group rounded-lg p-0.5", form.shape === s ? "bg-accent ring-1 ring-foreground/25" : "hover:bg-accent/60")}
              >
                <BotAvatar shape={s} color={form.color ?? bot.color} size={26} looking={form.shape === s} />
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {BOT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={t("newBotColor", { color: c })}
                onClick={() => setForm({ ...form, color: c })}
                className={cn("h-5 w-5 rounded-full ring-offset-2 ring-offset-background", form.color === c && "ring-2 ring-foreground/60")}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>
      </Section>
      <div className="grid grid-cols-2 gap-3">
        <Section title={t("panelModel")}>
          <input
            className={field}
            value={form.model ?? ""}
            placeholder={t("panelModelPlaceholder")}
            onChange={(e) => setForm({ ...form, model: e.target.value })}
          />
        </Section>
        <Section title={t("panelSleepAfter")}>
          <input
            className={field}
            type="number"
            min={5}
            max={1440}
            value={form.idleMinutes ?? 30}
            onChange={(e) => setForm({ ...form, idleMinutes: Number(e.target.value) || 30 })}
          />
        </Section>
      </div>
      <Section title={t("panelPhoneCalls")}>
        <BotCalls bot={bot} />
      </Section>
      {bot.projectId == null && !isSetupChat(bot) && (
        <Section title="Telegram">
          <div className="rounded-xl border border-border bg-card/60">
            <TelegramPlace place={{ k: "bot", id: bot.id }} className="px-3" />
          </div>
        </Section>
      )}
      {!isSetupChat(bot) && (
        <Section title={tt("memberTitle")}>
          <TeamMembership bot={bot} />
        </Section>
      )}
      {/* Renders nothing unless an endpoint exists, so one machine sees no choice. */}
      <DockerEndpointPicker
        value={form.dockerEndpointId ?? null}
        onChange={(id) => setForm({ ...form, dockerEndpointId: id })}
        mountOnlyRepos={[]}
        title={t("panelRunsOn")}
        description={t("panelRunsOnHint")}
      />
      {(form.dockerEndpointId ?? null) !== (bot.dockerEndpointId ?? null) && (
        <p className="text-[11px] text-amber-300/90">
          {t("panelRunsOnChanged")}
        </p>
      )}
      <div className="flex items-center justify-between pt-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          disabled={remove.isPending}
          onClick={() => setConfirmDelete(true)}
        >
          {remove.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          {t("panelDeleteBot")}
        </Button>
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={t("panelDeleteConfirm", { name: bot.name })}
          description={t("panelDeleteHint")}
          confirmLabel={t("panelDeleteBot")}
          onConfirm={() => remove.mutate()}
        />
        <Button type="submit" size="sm" className="rounded-full px-4" disabled={!form.name.trim() || save.isPending}>
          {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {tc("save")}
        </Button>
      </div>
    </form>
  );
}

/**
 * What each of the bot's own MCP servers says right now (spec 37), and the
 * one button that cannot live anywhere else: **Sign in**, for a server whose
 * authentication is OAuth rather than a key. It opens a terminal and the
 * consent page on the bot's own screen, because the sign-in has to happen
 * inside the computer — that is where the browser and the callback are — and
 * the token it leaves behind outlives that computer.
 *
 * Asking costs a health check from inside the computer, so it is asked once
 * when the panel opens (and when you press Check again), not on a timer.
 */
function McpServers({ bot }: { bot: BotListItem }) {
  const t = useT("bots");
  const { toast } = useToast();
  const names = Object.keys(bot.mcpServers ?? {});
  const status = useQuery({
    queryKey: ["bot-mcp", bot.id],
    queryFn: () => getBotMcpServers(bot.id),
    enabled: names.length > 0,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const signIn = useMutation({
    mutationFn: (server: string) => signInBotMcp(bot.id, server),
    onSuccess: () =>
      toast({
        title: t("mcpSignInOpen"),
        description: t("mcpSignInOpenHint"),
      }),
    onError: (err) =>
      toast({
        title: t("mcpSignInFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  if (names.length === 0) return null;
  const servers = status.data?.servers ?? [];

  return (
    <div className="space-y-1.5 rounded-xl border border-border bg-card/60 p-2">
      {status.isLoading && (
        <p className="flex items-center gap-1.5 px-1 py-0.5 text-[11.5px] text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          {t("mcpAsking")}
        </p>
      )}
      {status.isError && (
        <p className="px-1 text-[11.5px] text-destructive">
          {status.error instanceof Error ? status.error.message : t("mcpAskFailed")}
        </p>
      )}
      {servers.map((s) => (
        <div key={s.name} className="flex items-center gap-2 px-1 py-0.5">
          <span className="min-w-0 flex-1">
            <span className="block truncate font-mono text-[12px]">{s.name}</span>
            <McpState server={s} />
          </span>
          {s.state === "needs-auth" && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-7 shrink-0 rounded-full px-2.5 text-[11.5px]"
              disabled={signIn.isPending}
              onClick={() => signIn.mutate(s.name)}
            >
              {signIn.isPending && signIn.variables === s.name ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <KeyRound className="h-3 w-3" />
              )}
              {t("mcpSignIn")}
            </Button>
          )}
        </div>
      ))}
      <button
        type="button"
        onClick={() => void status.refetch()}
        disabled={status.isFetching}
        className="flex items-center gap-1.5 px-1 pt-0.5 text-[11.5px] text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        <RefreshCw className={cn("h-3 w-3", status.isFetching && "animate-spin")} />
        {t("mcpCheckAgain")}
      </button>
    </div>
  );
}

function McpState({ server }: { server: BotMcpServerStatus }) {
  const t = useT("bots");
  const tc = useT("common");
  const line = "flex items-center gap-1 text-[11px]";
  switch (server.state) {
    case "connected":
      return (
        <span className={cn(line, "text-emerald-400")}>
          <Check className="h-3 w-3" />
          {t("connectAppConnected")}
        </span>
      );
    case "needs-auth":
      return (
        <span className={cn(line, "text-amber-300/90")}>
          <KeyRound className="h-3 w-3" />
          {t("mcpNeedsAuth")}
        </span>
      );
    case "failed":
      return (
        <span className={cn(line, "text-destructive")}>
          <AlertTriangle className="h-3 w-3" />
          {server.detail ?? t("mcpCouldNotConnect")}
        </span>
      );
    case "asleep":
      return <span className={cn(line, "text-muted-foreground")}>{t("mcpAsleep")}</span>;
    case "not-checked":
      return (
        <span className={cn(line, "text-muted-foreground")}>
          {server.missingSecret
            ? t("mcpNotLoaded", { detail: server.detail ?? "" })
            : t("mcpRunsAsCommand")}
        </span>
      );
    default:
      return <span className={cn(line, "text-muted-foreground")}>{server.detail ?? tc("unknown")}</span>;
  }
}
