"use client";

// Bots (spec 31): AI teammates, each with its own ephemeral computer.
// An inbox of bots on the left (latest message, unread dot), the conversation
// in the middle, the bot's panel on the right (activity, computer, settings).
// The computer opens as a big live screen you can take control of, or anchored
// to the right of the chat so you can watch while you type (D-94).
//
// Both sides fold away: the inbox collapses to a rail of faces, and the right
// side holds either the panel or the computer, never both.
//
// The inbox is one workspace's team (D-87); the title bar's switcher is how
// you move between them.

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PreviewCard } from "@base-ui/react/preview-card";
import {
  ChevronRight,
  CirclePause,
  CirclePlay,
  Crown,
  FolderGit2,
  GripVertical,
  Sparkles,
  Users,
  Settings,
  Loader2,
  MessageSquare,
  MonitorPlay,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Play,
  PowerOff,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";

import { BotAvatar } from "@/components/bots/bot-avatar";
import { SandboxStatusBar } from "@/components/bots/sandbox-status-bar";
import {
  LocalProcessesStrip,
  startLocalProcesses,
  tailCommand,
  type LocalProcessView,
} from "@/components/bots/local-processes-strip";
import { BotChat } from "@/components/bots/bot-chat";
import { ComputerDialog, ComputerDock, useComputerControl } from "@/components/bots/bot-computer";
import { readPanelMemory, writePanelMemory } from "@/lib/panel-memory";
import { BotPanel } from "@/components/bots/bot-panel";
import {
  ProjectSandboxPanel,
  useProjectSandboxes,
  type PanelAsk,
} from "@/components/bots/project-sandbox-panel";
import { QuickOpen } from "@/components/bots/quick-open";
import { ProjectCard } from "@/components/bots/project-card";
import {
  ConversationSwitcher,
  PlaceChip,
  conversationTitle,
  conversationsNeedYou,
  conversationsActivity,
  conversationsSummary,
  useConversationActions,
} from "@/components/bots/project-conversations";
import { TeamSheet } from "@/components/bots/team-sheet";
import { NewBotDialog } from "@/components/bots/new-bot-dialog";
import { CommandPalette, usePaletteShortcut } from "@/components/layout/command-palette";
import { BotNotificationBell, BotNotifier, ChatPresence } from "@/components/bots/bot-notifications";
import { WorkspaceSwitcher } from "@/components/layout/workspace-switcher";
import { panelOf, SettingsPanel, type SettingsPanelKind } from "@/components/settings/settings-panel";
import { ChatLinkNames, OPEN_CHAT_EVENT } from "@/components/ui/chat-link";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ResizeHandle } from "@/components/ui/resize-handle";
import { Button } from "@/components/ui/button";
import { useBelowBreakpoint } from "@/hooks/use-breakpoint";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import {
  BOTS_KEYS,
  DOCK_DEFAULT_WIDTH,
  INBOX_DEFAULT_WIDTH,
  PANEL_DEFAULT_WIDTH,
  clampDockWidth,
  clampInboxWidth,
  clampPanelWidth,
  dockModeFor,
  rememberDockMode,
  type DockMode,
} from "@/lib/bot-layout";
import { botMood } from "@/lib/bot-mood";
import { groupBots, isProjectChat, isTeamChat, moveTeam, orderTeams, splitDisabled } from "@/lib/bot-groups";
import { shortcutNumbers, visibleBotIds } from "@/lib/bot-shortcuts";
import { useBotNumberShortcuts, useModifierGlyph, useModifierHeld } from "@/hooks/use-bot-shortcuts";
import type { BotLink } from "@/lib/bot-handoffs";
import { botAbout } from "@/lib/bot-summary";
import { HANDBACK_PROMPT } from "@/lib/bot-prompts";
import { cn } from "@/lib/utils";
import { hasScreen } from "@/lib/conversation-places";
import {
  deleteBot,
  getBotFeed,
  getBots,
  sendBotPrompt,
  restartBotComputer,
  startBotComputer,
  stopBotComputer,
  updateBot,
  updateConversation,
  type BotConversation,
  type BotFeed,
  type BotListItem,
} from "@/services/bots";
import { getTeams } from "@/services/teams-api";

// ---- Per-viewer memory (browser storage: a convenience, never required) -------

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // private mode / blocked storage: unread dots just reset
  }
}

/**
 * A stored preference, read only once this is running in a browser.
 *
 * Reading it while building the first render would be the obvious thing and is
 * the wrong one: the server has no storage, so it renders `fallback` and sends
 * that HTML; a client that starts from the stored value instead renders
 * something else, React finds the two do not match, and keeps the server's —
 * so a saved inbox width was both a console error and a width that did not
 * stick. Mounting first and reading after costs one extra paint.
 */
function useStored<T>(key: string, fallback: T, hydrate: (value: T) => T = (v) => v) {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    // set-state-in-effect is the point here, not an oversight: the stored value
    // must land *after* the first render, or it is the mismatch above.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValue(hydrate(readJson(key, fallback)));
    // Once, on mount. Every later write goes through the setter, and re-reading
    // storage because a callback changed identity would undo the user's edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [value, setValue] as const;
}

/** When each bot's latest message was last seen, to show unread dots and the NEW line. */
function useSeen() {
  const [seen, setSeen] = useStored<Record<string, string>>(BOTS_KEYS.seen, {});
  const markSeen = (botId: string, at: string | null) => {
    if (!at || seen[botId] === at) return;
    const next = { ...seen, [botId]: at };
    setSeen(next);
    writeJson(BOTS_KEYS.seen, next);
  };
  return { seen, markSeen };
}

function isUnread(bot: BotListItem, seenAt: string | undefined): boolean {
  if (!bot.previewAt || bot.activity === "working") return false;
  return !seenAt || new Date(bot.previewAt) > new Date(seenAt);
}

// ---- Page ---------------------------------------------------------------------

/**
 * Show this conversation when its chat opens. Written to storage before the
 * stored choices load (useStored), so they pick it up.
 */
function rememberConversation(botId: string, conversationId: string) {
  writeJson(BOTS_KEYS.conversationOf, { ...readJson<Record<string, string>>(BOTS_KEYS.conversationOf, {}), [botId]: conversationId });
}

export function BotsView() {
  const t = useT("bots");
  const tc = useT("common");
  // ⌘K from the dashboard links here with ?bot=<id>; a conversation's link
  // (botLink) adds &conversation=<id>.
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    const bot = params.get("bot");
    const conversation = params.get("conversation");
    if (bot && conversation) rememberConversation(bot, conversation);
    return bot;
  });
  // On a phone (below md) the inbox and the chat take turns at full width, like
  // a messaging app: picking a bot opens its chat, Back returns to the list.
  const narrow = useBelowBreakpoint(768);
  const [mobileChat, setMobileChat] = useState(() => selectedId !== null);
  const openBot = (id: string) => {
    setSelectedId(id);
    setMobileChat(true);
  };
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("bot") && !url.searchParams.has("conversation")) return;
    url.searchParams.delete("bot");
    url.searchParams.delete("conversation");
    window.history.replaceState(window.history.state, "", url.toString());
  }, []);
  const [creating, setCreating] = useState(false);
  // Installing a team was reachable only by curl until now (spec 43).
  const [paletteOpen, setPaletteOpen] = useState(false);
  usePaletteShortcut(setPaletteOpen);
  // Vault, Connect apps and Settings are modals here, not pages. Old links
  // (/settings?tab=…) are redirected to /bots?settings=1&tab=…, which opens
  // whichever of the three holds that section.
  const [panel, setPanel] = useState<{ kind: SettingsPanelKind; tab: string | null; intent?: string } | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("settings")) return null;
    const tab = params.get("tab");
    return { kind: panelOf(tab), tab };
  });
  const closePanel = (open: boolean) => {
    if (open) return;
    setPanel(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("settings")) {
      url.searchParams.delete("settings");
      url.searchParams.delete("tab");
      window.history.replaceState(window.history.state, "", url.toString());
    }
  };
  // The inbox folds to a rail of faces, so the chat and the bot's computer get
  // the whole window when you are watching one bot work.
  const [storedInboxOpen, setInboxOpen] = useStored(BOTS_KEYS.inbox, true);
  // A team folds shut and can be dragged past another; both are this viewer's,
  // not the workspace's, so they live in browser storage like the rest.
  const [closedTeams, setClosedTeams] = useStored<string[]>(BOTS_KEYS.teamsClosed, []);
  const [teamOrder, setTeamOrder] = useStored<string[]>(BOTS_KEYS.teamOrder, []);
  const [draggingTeam, setDraggingTeam] = useState<string | null>(null);
  /** Which team's shared settings are open, from its heading. */
  const [sheetTeam, setSheetTeam] = useState<string | null>(null);
  // Deactivated bots wait in a section of their own at the foot, folded.
  const [disabledOpen, setDisabledOpen] = useStored(BOTS_KEYS.disabledOpen, false);
  const toggleTeam = (id: string) => {
    const next = closedTeams.includes(id) ? closedTeams.filter((x) => x !== id) : [...closedTeams, id];
    setClosedTeams(next);
    writeJson(BOTS_KEYS.teamsClosed, next);
  };
  // A project's chat is one row; its conversations are in the chat's ▾ (spec 44).
  const [conversationOf, setConversationOf] = useStored<Record<string, string>>(BOTS_KEYS.conversationOf, {});
  /** The conversation shown for a project's chat: the one you had open, or the first that needs you. */
  const activeConversation = (b: BotListItem): string | null => {
    const list = b.conversations ?? [];
    const remembered = conversationOf[b.id];
    if (remembered && list.some((c) => c.id === remembered)) return remembered;
    return list.find((c) => !c.settledAt)?.id ?? list[0]?.id ?? null;
  };
  const pickConversation = (botId: string, conversationId: string) => {
    const next = { ...conversationOf, [botId]: conversationId };
    setConversationOf(next);
    writeJson(BOTS_KEYS.conversationOf, next);
    openBot(botId);
  };
  /** A notification's chat, in its own conversation when it names one. */
  const openTarget = (botId: string, conversationId?: string | null) =>
    conversationId ? pickConversation(botId, conversationId) : openBot(botId);
  // A chat link clicked in a message (ChatLink): shown here, without a reload.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const { botId, conversationId } = (e as CustomEvent<BotLink>).detail;
      e.preventDefault();
      if (conversationId) pickConversation(botId, conversationId);
      else openBot(botId);
    };
    window.addEventListener(OPEN_CHAT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, onOpen);
  });
  const dropTeam = (visible: string[], fromId: string, toId: string) => {
    const next = moveTeam(visible, fromId, toId);
    setTeamOrder(next);
    writeJson(BOTS_KEYS.teamOrder, next);
  };
  const [inboxWidth, setInboxWidth] = useStored(BOTS_KEYS.inboxWidth, INBOX_DEFAULT_WIDTH, clampInboxWidth);
  const showInbox = (next: boolean) => {
    setInboxOpen(next);
    writeJson(BOTS_KEYS.inbox, next);
  };
  // Written back once the drag settles, not on every pointer move.
  useEffect(() => {
    const timer = setTimeout(() => writeJson(BOTS_KEYS.inboxWidth, inboxWidth), 300);
    return () => clearTimeout(timer);
  }, [inboxWidth]);
  // Right-click targets: the dialogs live here, one of each, rather than one per row.
  const [renaming, setRenaming] = useState<BotListItem | null>(null);
  const [deleting, setDeleting] = useState<BotListItem | null>(null);
  const { seen, markSeen } = useSeen();

  const { data: bots, isLoading } = useQuery({
    queryKey: ["bots"],
    queryFn: getBots,
    refetchInterval: 4000,
  });
  // Only to name the inbox's sections (spec 43). Rarely changes, so it is not
  // polled: installing a team invalidates it.
  const { data: teams } = useQuery({ queryKey: ["teams"], queryFn: getTeams, staleTime: 60_000 });
  const teamNames = new Map((teams ?? []).map((s) => [s.id, s.name] as const));
  // A team installed from a chat is written by the assistant, so no mutation on
  // this page invalidates the list, and the section headed by an id it does not
  // know would keep that id until a reload. Seeing one asks for the list again.
  const unnamedTeam = (bots ?? []).some((b) => b.teamId && !teamNames.has(b.teamId));

  const qc = useQueryClient();
  const { toast } = useToast();
  const remove = useMutation({
    mutationFn: (id: string) => deleteBot(id),
    onSuccess: (_result, id) => {
      if (selectedId === id) setSelectedId(null);
      qc.invalidateQueries({ queryKey: ["bots"] });
    },
    onError: (err) =>
      toast({
        title: t("panelDeleteFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  useEffect(() => {
    if (unnamedTeam) void qc.invalidateQueries({ queryKey: ["teams"] });
  }, [unnamedTeam, qc]);

  // A link to a chat shows as "Bot · Conversation" (ChatLink).
  const chatLinkName = useCallback(
    ({ botId, conversationId }: BotLink) => {
      const to = bots?.find((b) => b.id === botId);
      if (!to) return null;
      const conversation = conversationId ? to.conversations?.find((c) => c.id === conversationId) : undefined;
      return conversation?.title ? `${to.name} · ${conversation.title}` : to.name;
    },
    [bots],
  );
  const { active: activeBots, disabled: disabledBots } = splitDisabled(bots ?? []);
  // Nothing picked yet: the first bot at work, not one that was put away.
  const selected = bots?.find((b) => b.id === selectedId) ?? activeBots[0] ?? bots?.[0] ?? null;
  // The list is ordered by activity, so "the first one" moves: /clear empties
  // the chat and another bot rises to the top. The one shown stays shown.
  // (Set while rendering, React's way to adjust state to what it derives.)
  if (selected && selectedId !== selected.id) setSelectedId(selected.id);
  const showChat = !narrow || mobileChat;
  // ⌘1–9 (Ctrl+1–9): the rows as they read on screen, numbered; holding the modifier shows the numbers.
  const shortcutIds = visibleBotIds(activeBots, teamNames, teamOrder, closedTeams);
  const numbers = shortcutNumbers(shortcutIds);
  const showNumbers = useModifierHeld();
  const glyph = useModifierGlyph();
  useBotNumberShortcuts((n) => {
    const id = shortcutIds[n - 1];
    if (id) openBot(id);
  });
  // The chat on screen, and in a project's chat its conversation: nothing in it notifies you.
  const openChatBot = showChat ? (selected?.id ?? null) : null;
  const openChatConversation = showChat && selected?.conversations ? activeConversation(selected) : null;
  const openChat = openChatBot ? { botId: openChatBot, conversationId: openChatConversation } : null;
  // A phone has no room for the folded rail or a dragged width.
  const inboxOpen = storedInboxOpen || narrow;

  return (
    <div className="flex min-h-0 flex-1">
      {/* Inbox */}
      <aside
        style={inboxOpen && !narrow ? { width: inboxWidth } : undefined}
        className={cn(
          "relative flex shrink-0 flex-col border-r border-border bg-sidebar",
          !inboxOpen && "w-[60px]",
          narrow && "w-full border-r-0",
          narrow && mobileChat && "hidden",
        )}
      >
        {inboxOpen && !narrow && (
          <ResizeHandle
            side="right"
            label={t("inboxResize")}
            onResize={(x) => setInboxWidth(clampInboxWidth(x))}
            onReset={() => setInboxWidth(INBOX_DEFAULT_WIDTH)}
          />
        )}
        {/* Doubles as the window's title bar in the macOS app: traffic lights
            on the left, drag anywhere that is not a button. Collapsed, the rail
            is narrower than the traffic lights, so it starts below them. */}
        {/* Wraps rather than squashes: at a narrow width — or behind the 88px
            the traffic lights need in the macOS app — the buttons drop to a
            second line instead of overlapping each other. */}
        <div
          data-tauri-drag-region
          className={cn(
            "flex shrink-0 flex-wrap items-center gap-2",
            inboxOpen
              ? "titlebar-inset-left min-h-14 px-3 py-2"
              : "titlebar-inset-top justify-center px-2 py-3",
          )}
        >
          {!inboxOpen ? (
            <Button
              size="icon-sm"
              variant="secondary"
              className="rounded-full"
              onClick={() => showInbox(true)}
              aria-label={t("inboxExpand")}
              title={t("inboxExpand")}
            >
              <PanelLeftOpen className="h-3.5 w-3.5" />
            </Button>
          ) : null}
          {!inboxOpen ? (
            <Button
              size="icon-sm"
              variant="ghost"
              className="rounded-full"
              onClick={() => setPaletteOpen(true)}
              aria-label={t("inboxSearch")}
              title={t("inboxSearchShortcut")}
            >
              <Search className="h-3.5 w-3.5" />
            </Button>
          ) : null}
          {!inboxOpen ? <BotNotificationBell onOpenBot={openTarget} openChat={openChat} /> : (
            <>
              <span data-tauri-drag-region className="min-w-0 flex-1 truncate px-1 text-[14px] font-semibold">
                <span className="titlebar-hide">{t("inboxTitle")}</span>
              </span>
              {/* The inbox below is this workspace's team (D-87). Switching
                  reloads /bots rather than the dashboard, so the simple view
                  stays the simple view. */}
              <WorkspaceSwitcher
                variant="compact"
                returnTo="/bots"
                onManage={() => setPanel({ kind: "settings", tab: "workspaces" })}
                onNew={() => setPanel({ kind: "settings", tab: "workspaces", intent: "new-workspace" })}
              />
              <BotNotificationBell onOpenBot={openTarget} openChat={openChat} />
              <button
                type="button"
                aria-label={t("inboxNew")}
                title={t("inboxNew")}
                onClick={() => setCreating(true)}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground transition-colors hover:bg-secondary/80"
              >
                <Plus className="h-4 w-4" />
              </button>
            </>
          )}
        </div>

        {inboxOpen && (
          // Search anything: bots, projects, workspaces, settings and every
          // chat's messages — the ⌘K palette.
          <div className="shrink-0 px-3 pb-2">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex h-8 w-full items-center gap-2 rounded-full bg-card px-3 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
              title={t("inboxSearchShortcut")}
            >
              <Search className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-left">{t("inboxSearch")}</span>
              <kbd className="rounded bg-muted px-1.5 font-mono text-[10px]">⌘K</kbd>
            </button>
          </div>
        )}

        <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          {isLoading && <Loader2 className="mx-auto my-6 h-4 w-4 animate-spin text-muted-foreground" />}
          {(() => {
            const row = (b: BotListItem) => {
              if (!b.conversations) {
                return (
                  <InboxRow
                    key={b.id}
                    bot={b}
                    teamName={b.teamId ? (teamNames.get(b.teamId) ?? null) : null}
                    collapsed={!inboxOpen}
                    shortcut={numbers.get(b.id) ?? null}
                    showShortcut={showNumbers}
                    glyph={glyph}
                    active={!narrow && b.id === selected?.id}
                    unread={b.id !== selected?.id && (isUnread(b, seen[b.id]) || b.needsInput)}
                    onSelect={() => openBot(b.id)}
                    onRename={() => setRenaming(b)}
                    onDelete={() => setDeleting(b)}
                  />
                );
              }
              // A project's chat: one row, with what its conversations are up to.
              const shown = b.id === selected?.id && !narrow ? activeConversation(b) : null;
              return (
                <InboxRow
                  key={b.id}
                  bot={b}
                  teamName={b.teamId ? (teamNames.get(b.teamId) ?? null) : null}
                  collapsed={!inboxOpen}
                  shortcut={numbers.get(b.id) ?? null}
                  showShortcut={showNumbers}
                  glyph={glyph}
                  active={!narrow && b.id === selected?.id}
                  unread={conversationsNeedYou(b.conversations, shown)}
                  summary={conversationsActivity(b.conversations, t, shown)}
                  onSelect={() => openBot(b.id)}
                  onRename={() => setRenaming(b)}
                  onDelete={() => setDeleting(b)}
                />
              );
            };
            // Grouped only when there are two groups or more (spec 43): with no
            // team, or with one that holds every bot, a heading says nothing.
            const grouped = groupBots(activeBots, teamNames);
            // Kept, not in the way: one folded heading under everything else.
            // The rail has no room for a heading, so there they are left out.
            const put = disabledBots.length > 0 && inboxOpen && (
              <div key="disabled" className="mt-3">
                <button
                  type="button"
                  onClick={() => {
                    setDisabledOpen(!disabledOpen);
                    writeJson(BOTS_KEYS.disabledOpen, !disabledOpen);
                  }}
                  title={disabledOpen ? t("inboxTeamFold") : t("inboxTeamShow")}
                  className="flex w-full items-center gap-1 rounded px-2 pb-1 pt-1 text-left"
                >
                  <ChevronRight
                    className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform", disabledOpen && "rotate-90")}
                  />
                  <span className="truncate text-[10px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                    {t("inboxDisabled")}
                  </span>
                  <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{disabledBots.length}</span>
                </button>
                {disabledOpen && disabledBots.map(row)}
              </div>
            );
            if (!grouped.grouped) return [...grouped.bots.map(row), put];
            const sections = orderTeams(grouped.sections, teamOrder);
            const visible = sections.flatMap((x) => (x.teamId ? [x.teamId] : []));
            const teams = sections.map((section, i) => {
              const id = section.teamId;
              const closed = Boolean(id && closedTeams.includes(id));
              return (
                <div key={id ?? "loose"} className={cn(i > 0 && "mt-3")}>
                  {section.label && id ? (
                    inboxOpen ? (
                      <div
                        draggable
                        onDragStart={(e) => {
                          setDraggingTeam(id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => setDraggingTeam(null)}
                        onDragOver={(e) => draggingTeam && draggingTeam !== id && e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (draggingTeam) dropTeam(visible, draggingTeam, id);
                          setDraggingTeam(null);
                        }}
                        className={cn(
                          "group/team flex cursor-grab items-center gap-1 rounded px-2 pb-1 pt-1 active:cursor-grabbing",
                          draggingTeam === id && "opacity-40",
                          draggingTeam && draggingTeam !== id && "border-t border-dashed border-border",
                        )}
                      >
                        {/* Nothing said a heading could be dragged, so nobody tried. */}
                        <GripVertical className="-ml-1.5 h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/team:opacity-60" />
                        <button
                          type="button"
                          onClick={() => toggleTeam(id)}
                          title={closed ? t("inboxTeamShow") : t("inboxTeamFold")}
                          className="flex min-w-0 flex-1 items-center gap-1 text-left"
                        >
                          <ChevronRight
                            className={cn(
                              "h-3 w-3 shrink-0 text-muted-foreground transition-transform",
                              !closed && "rotate-90",
                            )}
                          />
                          <span className="truncate text-[10px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                            {section.label}
                          </span>
                          <span className="shrink-0 rounded border border-border px-1 text-[9px] tracking-wide text-muted-foreground">
                            {t("inboxTeamBadge")}
                          </span>
                          {/* Folded, the count is the only thing left saying how big it is. */}
                          {closed && (
                            <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                              {section.bots.length}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSheetTeam(id)}
                          aria-label={t("inboxTeamSharesLabel", { team: section.label })}
                          title={t("inboxTeamShares")}
                          className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/team:opacity-100"
                        >
                          <SlidersHorizontal className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      // Collapsed: a rule, since there is no room for the name.
                      <div className="mx-auto my-1.5 h-px w-6 bg-border" />
                    )
                  ) : null}
                  {!closed && section.bots.map(row)}
                  {/* The loose bots get no heading: "Sin equipo" is a label for an absence. */}
                  {section.teamId === null && inboxOpen && <div className="mx-2 mt-2 h-px bg-border" />}
                </div>
              );
            });
            return [...teams, put];
          })()}
        </nav>

        <div
          className={cn(
            "flex h-14 shrink-0 items-center border-t border-border",
            inboxOpen ? "px-3" : "justify-center px-2",
          )}
        >
          {/* Nexus is run from here (spec 39): settings open over it. */}
          <button
            type="button"
            onClick={() => setPanel({ kind: "settings", tab: null })}
            className={cn(
              "flex items-center gap-2 rounded-full py-1.5 text-[12.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
              inboxOpen ? "px-2" : "px-2.5",
            )}
            title={t("inboxNexusSettings")}
            aria-label={t("inboxNexusSettings")}
          >
            <Settings className="h-3.5 w-3.5" />
            {inboxOpen && tc("settings")}
          </button>
          {inboxOpen && !narrow && (
            <Button
              size="icon-sm"
              variant="ghost"
              className="ml-auto rounded-full"
              onClick={() => showInbox(false)}
              aria-label={t("inboxCollapse")}
              title={t("inboxCollapse")}
            >
              <PanelLeftClose className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </aside>

      {!showChat ? null : selected ? (
        <ChatLinkNames.Provider value={chatLinkName}>
          <BotWorkspace
            key={`${selected.id}:${activeConversation(selected) ?? ""}`}
            bot={selected}
            conversationId={selected.conversations ? activeConversation(selected) : null}
            onPickConversation={(id) => pickConversation(selected.id, id)}
            seenAt={seen[selected.id] ?? null}
            onSeen={(at) => markSeen(selected.id, at)}
            onDeleted={() => {
              setSelectedId(null);
              setMobileChat(false);
            }}
            team={bots ?? []}
            onOpenBot={openBot}
            narrow={narrow}
            onBack={narrow ? () => setMobileChat(false) : undefined}
            onOpenSettings={(tab) => setPanel({ kind: "settings", tab })}
          />
        </ChatLinkNames.Provider>
      ) : (
        !isLoading && <EmptyTeam onCreate={() => setCreating(true)} />
      )}

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        projectId={selected?.projectId ?? null}
        onOpenBot={openBot}
        onOpenSettings={(tab) => setPanel({ kind: "settings", tab: tab || null })}
        onNewBot={() => setCreating(true)}
      />
      {/* Opened from a team's heading in the inbox, as well as from a bot's panel. */}
      <TeamSheet teamId={sheetTeam} onClose={() => setSheetTeam(null)} onPickBot={openBot} />
      <BotNotifier openChat={openChat} />
      <ChatPresence botId={showChat ? (selected?.id ?? null) : null} />
      <NewBotDialog open={creating} onOpenChange={setCreating} onCreated={openBot} />
      <Dialog open={panel !== null} onOpenChange={closePanel}>
        <DialogContent className="flex h-[min(88vh,860px)] flex-col gap-0 overflow-hidden p-5 sm:max-w-[min(1120px,94vw)]">
          <DialogTitle className="sr-only">
            {panel?.kind === "vault" ? "Vault" : panel?.kind === "apps" ? t("inboxConnectApps") : tc("settings")}
          </DialogTitle>
          {/* Keyed so switching from one panel to another starts on its own section. */}
          {panel && <SettingsPanel key={`${panel.kind}:${panel.intent ?? ""}`} panel={panel.kind} initialTab={panel.tab} intent={panel.intent} />}
        </DialogContent>
      </Dialog>
      {/* Keyed so the field starts from whichever bot was right-clicked,
          without an effect that writes state on open. */}
      <RenameBotDialog key={renaming?.id ?? "none"} bot={renaming} onClose={() => setRenaming(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleting ? t("panelDeleteConfirm", { name: deleting.name }) : t("inboxDeleteThisBot")}
        description={
          deleting?.kind === "nexus" && deleting.projectId
            ? t("inboxDeleteProjectHint")
            : t("panelDeleteHint")
        }
        confirmLabel={t("panelDeleteBot")}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

/** Rename from the inbox, without opening the bot's settings. */
function RenameBotDialog({ bot, onClose }: { bot: BotListItem | null; onClose: () => void }) {
  const t = useT("bots");
  const tc = useT("common");
  const [name, teamName] = useState(bot?.name ?? "");
  const qc = useQueryClient();
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: (next: string) => updateBot(bot!.id, { name: next }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bots"] });
      onClose();
    },
    onError: (err) =>
      toast({
        title: t("renameFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });
  const trimmed = name.trim();
  return (
    <Dialog open={bot !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t("renameTitle")}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed && trimmed !== bot?.name) save.mutate(trimmed);
            else onClose();
          }}
        >
          <Input
            autoFocus
            value={name}
            onChange={(e) => teamName(e.target.value)}
            placeholder={tc("name")}
            maxLength={60}
          />
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!trimmed || save.isPending}>
              {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function InboxRow({
  bot,
  collapsed,
  active,
  unread,
  onSelect,
  onRename,
  onDelete,
  summary,
  teamName = null,
  shortcut = null,
  showShortcut = false,
  glyph = "⌘",
}: {
  /** Its place in ⌘1–9 (Ctrl+1–9), when it is one of the first nine; shown while the modifier is held. */
  shortcut?: number | null;
  showShortcut?: boolean;
  glyph?: string;
  /** Its team's name, for the card the pointer brings up. */
  teamName?: string | null;
  /** A project's chat (spec 44): what its conversations are up to, in place of the last message; none, the last message. */
  summary?: string | null;
  bot: BotListItem;
  /** The rail: just the face, with its name in the tooltip. */
  collapsed: boolean;
  active: boolean;
  unread: boolean;
  onSelect: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const t = useT("bots");
  const working = bot.activity === "working" || bot.activity === "starting";
  const asleep = bot.activity === "off";
  const qc = useQueryClient();
  const { toast } = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: ["bots"] });
  const failed = (title: string) => (err: unknown) =>
    toast({ title, description: err instanceof Error ? err.message : undefined, variant: "destructive" });
  const wake = useMutation({
    mutationFn: () => startBotComputer(bot.id),
    onSuccess: refresh,
    onError: failed(t("computerWakeFailed")),
  });
  const sleep = useMutation({
    mutationFn: () => stopBotComputer(bot.id),
    onSuccess: refresh,
    onError: failed(t("computerSleepFailed")),
  });
  const off = Boolean(bot.disabledAt);
  const setDisabled = useMutation({
    mutationFn: (disabled: boolean) => updateBot(bot.id, { disabled }),
    onSuccess: (_bot, disabled) => {
      void refresh();
      // It leaves the list: say where it went, or it reads as deleted.
      if (disabled) toast({ title: t("inboxDeactivated", { name: bot.name }), description: t("inboxDeactivatedHint") });
    },
    onError: failed(t("inboxDisableFailed")),
  });
  // The team's own chat (D-127): the one you talk to about the team.
  const lead = isTeamChat(bot);
  const about = botAbout(bot);
  const model = [bot.model ?? t("modelDefault"), bot.effort].filter(Boolean).join(" · ");
  return (
    // Resting the pointer on a row says what the bot is about, without opening it.
    <PreviewCard.Root>
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <PreviewCard.Trigger
            delay={450}
            closeDelay={80}
            render={
              <button
                type="button"
                onClick={onSelect}
                aria-keyshortcuts={shortcut ? `${glyph === "⌘" ? "Meta" : "Control"}+${shortcut}` : undefined}
                className={cn(
                  "group flex w-full items-center rounded-xl text-left transition-colors",
                  collapsed ? "justify-center px-0 py-1.5" : "gap-3 px-2.5 py-2",
                  active ? "bg-accent" : "hover:bg-accent/50",
                  off && "opacity-55",
                )}
              />
            }
          />
        }
      >
        <span className="relative shrink-0">
          <BotAvatar
            shape={bot.shape}
            color={bot.color}
            size={collapsed ? 34 : 38}
            mood={off ? "sleeping" : botMood(bot)}
            looking={active}
          />
          {collapsed && lead && (
            <span
              className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-sidebar text-amber-500"
              aria-label={t("inboxTeamLead")}
            >
              <Crown className="h-2.5 w-2.5" />
            </span>
          )}
          {collapsed && showShortcut && shortcut && (
            <ShortcutBadge glyph={glyph} n={shortcut} className="absolute -bottom-1.5 left-1/2 -translate-x-1/2" />
          )}
          {collapsed && unread && !off && (
            <span
              className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-sky-500 ring-2 ring-sidebar"
              aria-label={t("inboxUnread")}
            />
          )}
        </span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 truncate text-[13.5px]">
                <span className={cn("truncate", lead && "font-semibold")}>{bot.name}</span>
                {lead && (
                  <span className="shrink-0 text-amber-500" title={t("inboxTeamLead")} aria-label={t("inboxTeamLead")}>
                    <Crown className="h-3 w-3" />
                  </span>
                )}
              </span>
              {summary ? (
                <span className="block truncate text-[12px] text-muted-foreground">{summary}</span>
              ) : (
              <span className={cn("block truncate text-[12px]", working ? "text-sky-400" : "text-muted-foreground")}>
                {working ? (bot.activity === "starting" ? t("inboxWakingUp") : t("panelWorking")) : (bot.preview ?? bot.role ?? t("inboxNoMessages"))}
              </span>
              )}
            </span>
            {showShortcut && shortcut && <ShortcutBadge glyph={glyph} n={shortcut} />}
            {unread && !off && <span className="h-2 w-2 shrink-0 rounded-full bg-sky-500" aria-label={t("inboxUnread")} />}
          </>
        )}
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onClick={onSelect}>
          <MessageSquare />
          {t("inboxOpenChat")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        {asleep ? (
          <ContextMenuItem disabled={wake.isPending} onClick={() => wake.mutate()}>
            <Play />
            {t("computerWake")}
          </ContextMenuItem>
        ) : (
          <ContextMenuItem disabled={sleep.isPending} onClick={() => sleep.mutate()}>
            <PowerOff />
            {t("computerSleep")}
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={onRename}>
          <Pencil />
          {t("inboxRename")}
        </ContextMenuItem>
        <ContextMenuItem disabled={setDisabled.isPending} onClick={() => setDisabled.mutate(!off)}>
          {off ? <CirclePlay /> : <CirclePause />}
          {off ? t("inboxActivate") : t("inboxDeactivate")}
        </ContextMenuItem>
        <ContextMenuItem variant="destructive" onClick={onDelete}>
          <Trash2 />
          {t("panelDeleteBot")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
      <PreviewCard.Portal>
        <PreviewCard.Positioner side="right" align="start" sideOffset={10} className="isolate z-50">
          <PreviewCard.Popup className="w-72 origin-(--transform-origin) rounded-lg bg-popover p-3 text-[12.5px] text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0">
            <p className="flex items-center gap-1.5 text-[13.5px] font-semibold">
              <span className="truncate">{bot.name}</span>
              {lead && <Crown className="h-3 w-3 shrink-0 text-amber-500" />}
            </p>
            {about && <p className="mt-1 line-clamp-5 leading-relaxed text-muted-foreground">{about}</p>}
            <ul className="mt-2 space-y-1 text-muted-foreground [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0">
              <li className="flex items-center gap-2">
                {lead ? <Users /> : isProjectChat(bot) ? <FolderGit2 /> : bot.kind === "bot" ? <MonitorPlay /> : <MessageSquare />}
                <span className="truncate">
                  {lead
                    ? t("aboutKindTeamChat")
                    : isProjectChat(bot)
                      ? t("aboutKindProject")
                      : bot.kind === "bot"
                        ? t("aboutKindComputer")
                        : bot.kind === "assistant"
                          ? t("aboutKindAssistant")
                          : t("aboutKindSetup")}
                </span>
              </li>
              {teamName && !lead && (
                <li className="flex items-center gap-2">
                  <Users />
                  <span className="truncate">{teamName}</span>
                </li>
              )}
              {bot.conversations && (
                <li className="flex items-center gap-2">
                  <MessageSquare />
                  <span className="truncate">{conversationsSummary(bot.conversations, t)}</span>
                </li>
              )}
              <li className="flex items-center gap-2">
                <Sparkles />
                <span className="truncate">{model}</span>
              </li>
              {off && (
                <li className="flex items-center gap-2">
                  <CirclePause />
                  <span className="truncate">{t("aboutDeactivated")}</span>
                </li>
              )}
            </ul>
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}

/** "⌘1": which key reaches this row, while the modifier is held. */
function ShortcutBadge({ glyph, n, className }: { glyph: string; n: number; className?: string }) {
  return (
    <kbd
      aria-hidden
      className={cn(
        "shrink-0 rounded-md bg-foreground px-1.5 py-px font-mono text-[10px] leading-4 font-semibold whitespace-nowrap text-background shadow-sm animate-in fade-in-0 zoom-in-95",
        className,
      )}
    >
      {glyph}
      {glyph.length > 1 ? " " : ""}
      {n}
    </kbd>
  );
}

function EmptyTeam({ onCreate }: { onCreate: () => void }) {
  const t = useT("bots");
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 p-10 text-center">
      <BotAvatar shape="blob" color="#ec4899" size={84} />
      <div className="max-w-md space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("emptyTitle")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("emptyBody")}
        </p>
      </div>
      <Button onClick={onCreate} className="rounded-full px-4">
        <Plus className="h-4 w-4" />
        {t("emptyCreate")}
      </Button>
    </div>
  );
}

// ---- One bot ----------------------------------------------------------------------

function BotWorkspace({
  bot,
  conversationId = null,
  onPickConversation,
  seenAt,
  onSeen,
  onDeleted,
  team,
  onOpenBot,
  onOpenSettings,
  narrow = false,
  onBack,
}: {
  /** A phone: the details panel is a full-screen sheet and the screen only ever a dialog. */
  narrow?: boolean;
  /** Back to the inbox, on a phone. */
  onBack?: () => void;
  /** The conversation shown, on a project's chat (spec 44). */
  conversationId?: string | null;
  onPickConversation?: (id: string) => void;
  bot: BotListItem;
  seenAt: string | null;
  onSeen: (at: string | null) => void;
  onDeleted: () => void;
  /** Every bot, for teammate messages (avatars, names, links). */
  team: BotListItem[];
  onOpenBot: (id: string) => void;
  /** Settings over the bots view, on a section (a chat card's "Open in Vault"). */
  onOpenSettings: (tab: string) => void;
}) {
  const t = useT("bots");
  const { toast } = useToast();
  const qc = useQueryClient();
  const feedKey = ["bot-feed", bot.id, conversationId];
  const conversation: BotConversation | null = bot.conversations?.find((c) => c.id === conversationId) ?? null;
  // The screen opens as a dialog unless you anchor it: full height right of
  // the chat, or under the bot's details in the panel. The choice is per bot
  // and off by default — only some bots work in a browser — and this component
  // is keyed by bot id, so the state starts fresh on each one.
  // On a phone the panel would cover the chat, so it starts shut there.
  const [panelOpen, setPanelOpen] = useState(() => !narrow && readJson(BOTS_KEYS.panel, true));
  const [storedDockMode, setDockMode] = useState<DockMode>(() =>
    dockModeFor(readJson(BOTS_KEYS.dock, {}), bot.id),
  );
  const [panelWidth, setPanelWidth] = useState(() =>
    clampPanelWidth(readJson(BOTS_KEYS.panelWidth, PANEL_DEFAULT_WIDTH)),
  );
  const [dockWidth, setDockWidth] = useState(() =>
    typeof window === "undefined"
      ? DOCK_DEFAULT_WIDTH
      : clampDockWidth(readJson(BOTS_KEYS.dockWidth, DOCK_DEFAULT_WIDTH), window.innerWidth),
  );
  // Nowhere to anchor a screen beside a phone's chat: it is always the dialog.
  const dockMode: DockMode = narrow ? "off" : storedDockMode;
  const [computerOpen, setComputerOpen] = useState(false);
  // A project chat's right panel is its sandbox (spec 39): it opens by itself
  // once there is one, and stays as the user leaves it after that.
  const projectSandboxes = useProjectSandboxes(bot.kind === "nexus" ? bot.projectId : null);
  // It opens by itself only while a sandbox is being set up (its setup log);
  // otherwise "Details" opens it.
  const booting = (projectSandboxes.data ?? []).some((s) => s.status === "provisioning" || s.status === "pending");
  // The newest sandbox that is booting or just failed: the strip over the composer.
  const statusSandbox =
    (projectSandboxes.data ?? []).find((s) => !s.archived && (s.status === "provisioning" || s.status === "pending" || s.status === "error")) ?? null;
  // The right column: the sandbox (by itself once there is one) or Details.
  // Remembered per project, so coming back to this chat finds it as it was.
  const [pane, setPane] = useState<"sandbox" | "none" | null>(() =>
    bot.projectId && readPanelMemory(bot.projectId)?.open ? "sandbox" : null,
  );
  const shownPane = bot.projectId ? (pane ?? (booting ? "sandbox" : "none")) : "none";
  // A surface something asked the panel to open (the floating card), and
  // whether the panel is expanded over the chat.
  const [surfaceAsk, setSurfaceAsk] = useState<PanelAsk | null>(null);
  // ⌘P (Ctrl+P): the quick open, in a project's chat only.
  const [quickOpen, setQuickOpen] = useState(false);
  const quickOpenHere = bot.kind === "nexus" && Boolean(bot.projectId);
  useEffect(() => {
    if (!quickOpenHere) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") {
        // Captured first, so a terminal or the editor does not take it (or the browser print).
        e.preventDefault();
        e.stopPropagation();
        setQuickOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [quickOpenHere]);
  const conversationActions = useConversationActions(bot, (id) => onPickConversation?.(id));
  /** Each process's live output in a panel terminal (tail of its log). */
  const openProcesses = (procs: LocalProcessView[]) => {
    if (!procs.length) return;
    setPane("sandbox");
    setSurfaceAsk({
      kind: "terminal",
      at: Date.now(),
      run: procs.map((p) => ({ repo: p.repo, command: tailCommand(p.logPath), label: p.label })),
    });
  };
  /** Start commands on this Mac — the chat's Run card, the project card's Run list. */
  const runCommands = (commands: { repo: string; command: string; label: string }[]) => {
    if (!bot.projectId) return;
    // Detached processes, so they outlive a reload; the terminal only shows their output.
    void startLocalProcesses(bot.projectId, commands)
      .then((started) => {
        qc.invalidateQueries({ queryKey: ["local-processes", bot.projectId] });
        openProcesses(started);
      })
      .catch((err) => toast({ title: t("workspaceStartFailed"), description: (err as Error).message, variant: "destructive" }));
  };
  const [cardOpen, setCardOpen] = useState(false);
  // A wide chat keeps the project card pinned at its top right (and leaves it
  // room); a narrow one shows it as a popover from the chat's name.
  const [chatWidth, setChatWidth] = useState(0);
  const chatObserver = useRef<ResizeObserver | null>(null);
  const chatColumnRef = useCallback((el: HTMLDivElement | null) => {
    chatObserver.current?.disconnect();
    if (!el) return;
    chatObserver.current = new ResizeObserver(([entry]) => setChatWidth(Math.round(entry!.contentRect.width)));
    chatObserver.current.observe(el);
  }, []);
  const pinCard = Boolean(bot.projectId) && chatWidth >= 980;
  const [sandboxExpanded, setSandboxExpanded] = useState(() =>
    bot.projectId ? (readPanelMemory(bot.projectId)?.expanded ?? false) : false,
  );
  useEffect(() => {
    if (bot.projectId) writePanelMemory(bot.projectId, { open: shownPane === "sandbox", expanded: sandboxExpanded });
  }, [bot.projectId, shownPane, sandboxExpanded]);
  // Frozen when the chat opens, so the NEW line stays put while you read.
  const [seenAtOpen] = useState(seenAt);

  const { data: feed } = useQuery({
    queryKey: feedKey,
    queryFn: () => getBotFeed(bot.id, conversationId),
    refetchInterval: (q) => {
      const d = q.state.data as BotFeed | undefined;
      const live =
        d?.session?.status === "starting" ||
        d?.runs.some((r) => r.status === "queued" || r.status === "running") ||
        d?.approvals?.some((a) => a.sendRuns.some((r) => r.status === "queued" || r.status === "running"));
      return live ? 1500 : 5000;
    },
  });

  // Reading the chat marks its latest message seen.
  useEffect(() => {
    onSeen(bot.previewAt);
  }, [bot.previewAt]); // eslint-disable-line react-hooks/exhaustive-deps
  // …and in a project's chat, the conversation on screen is read (spec 44).
  const unreadHere = conversation?.state === "unread" || conversation?.state === "waiting";
  useEffect(() => {
    if (!unreadHere || !conversationId) return;
    void updateConversation(bot.id, conversationId, { read: true })
      .then(() => qc.invalidateQueries({ queryKey: ["bots"] }))
      .catch(() => undefined);
  }, [unreadHere, conversationId, bot.id, qc]);

  const firstUnreadId = seenAtOpen
    ? (feed?.runs.find((r) => r.finishedAt && new Date(r.finishedAt) > new Date(seenAtOpen))?.id ?? null)
    : null;

  // Driving the computer is remembered above the screen, so moving it between
  // the dialog and the dock does not quietly hand it back to the bot.
  const control = useComputerControl(feed?.session?.id ?? null);

  const showPanel = (next: boolean) => {
    setPanelOpen(next);
    // A phone's choice is not the desk's: opening details there must not
    // leave the panel shut on the laptop.
    if (!narrow) writeJson(BOTS_KEYS.panel, next);
  };
  /** Where the screen lives. Leaving the anchored screen while driving hands
   *  the computer back, the same as closing it. */
  const anchorScreen = (mode: DockMode) => {
    if (dockMode === "right" && mode !== "right" && control.inControl) {
      control.release();
      onHandBack();
    }
    setDockMode(mode);
    writeJson(BOTS_KEYS.dock, rememberDockMode(readJson(BOTS_KEYS.dock, {}), bot.id, mode));
    // Anchoring takes the screen out of the dialog, and the panel is where the
    // "under the details" one lives, so it has to be open.
    if (mode !== "off") setComputerOpen(false);
    if (mode === "right") showPanel(false);
    if (mode === "panel") showPanel(true);
  };
  const togglePanel = () => {
    // Closing the panel takes its screen with it.
    if (panelOpen && dockMode === "panel") anchorScreen("off");
    else showPanel(!panelOpen);
  };

  // A dragged width is written back once the drag settles, not 60 times a second.
  useEffect(() => {
    const timer = setTimeout(() => writeJson(BOTS_KEYS.dockWidth, dockWidth), 300);
    return () => clearTimeout(timer);
  }, [dockWidth]);
  useEffect(() => {
    const timer = setTimeout(() => writeJson(BOTS_KEYS.panelWidth, panelWidth), 300);
    return () => clearTimeout(timer);
  }, [panelWidth]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: feedKey });
    qc.invalidateQueries({ queryKey: ["bots"] });
  };
  const onError = (title: string) => (err: unknown) =>
    toast({ title, description: err instanceof Error ? err.message : undefined, variant: "destructive" });
  const start = useMutation({ mutationFn: () => startBotComputer(bot.id), onSuccess: refresh, onError: onError(t("computerWakeFailed")) });
  const stop = useMutation({ mutationFn: () => stopBotComputer(bot.id), onSuccess: refresh, onError: onError(t("computerStopFailed")) });
  // A fresh computer without losing the chat (spec 37) — the usual fix for a
  // wedged desktop, and what the bot asks for itself with a restart block.
  const restart = useMutation({ mutationFn: () => restartBotComputer(bot.id), onSuccess: refresh, onError: onError(t("computerRestartFailed")) });
  // Back from driving: the bot looks at what you did and carries on. If it is
  // already working (you took over mid-task), it sees the screen on its own.
  const handBack = useMutation({
    mutationFn: () => sendBotPrompt(bot.id, HANDBACK_PROMPT, conversationId),
    onSuccess: refresh,
    onError: onError(t("computerHandBackFailed")),
  });
  const onHandBack = () => {
    const busy = feed?.runs.some((r) => r.status === "queued" || r.status === "running");
    if (!busy && !handBack.isPending) handBack.mutate();
  };

  // The Nexus chat (spec 39) is only a chat: no computer, no details panel.
  if (bot.kind === "nexus") {
    return (
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {!(shownPane === "sandbox" && sandboxExpanded) && (
        // The chat's own column: the floating card hangs under its name and
        // stays centred on the chat, whatever the panel beside it does.
        <div ref={chatColumnRef} className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <BotChat
          bot={bot}
          feed={feed}
          firstUnreadId={firstUnreadId}
          onBack={onBack}
          compact={narrow}
          conversationId={conversationId}
          conversationLabel={conversation ? conversationTitle(conversation, t) : null}
          titleMenu={
            bot.conversations && onPickConversation ? (
              <ConversationSwitcher
                bot={bot}
                conversations={bot.conversations}
                activeId={conversationId}
                onPick={onPickConversation}
                compact={narrow}
              />
            ) : null
          }
          composerChip={conversation ? <PlaceChip bot={bot} conversation={conversation} /> : null}
          headerAction={
            conversation && hasScreen(conversation.place) && conversation.sandboxId ? (
              <Button
                size={narrow ? "icon-sm" : "sm"}
                className={cn("rounded-full bg-orange-500 text-white hover:bg-orange-500/90", !narrow && "px-3")}
                title={t("panelScreen")}
                aria-label={t("panelScreen")}
                onClick={() => {
                  setPane("sandbox");
                  setSurfaceAsk({ kind: "preview", at: Date.now() });
                }}
              >
                <MonitorPlay className="h-3.5 w-3.5" />
                {!narrow && t("panelScreen")}
              </Button>
            ) : null
          }
          // "Details" opens the panel: terminals, files, setup log, preview, settings.
          panelOpen={shownPane === "sandbox"}
          onTogglePanel={() => setPane(shownPane === "sandbox" ? "none" : "sandbox")}
          onTitleClick={bot.projectId && !pinCard ? () => setCardOpen((v) => !v) : undefined}
          onOpenSettings={(tab) => onOpenSettings(tab)}
          aboveComposer={
            bot.projectId ? (
              <>
                {statusSandbox && (
                  <SandboxStatusBar
                    projectId={bot.projectId}
                    sandbox={statusSandbox}
                    color={bot.color}
                    onOpenLog={() => {
                      setPane("sandbox");
                      setSurfaceAsk({ kind: "log", at: Date.now() });
                    }}
                  />
                )}
                <LocalProcessesStrip projectId={bot.projectId} onOpen={(p) => openProcesses([p])} />
              </>
            ) : null
          }
          onRun={runCommands}
          insetRight={pinCard ? 340 : 0}
          dockMode="off"
          onDockMode={() => {}}
          onOpenComputer={() => {}}
          onChange={refresh}
          team={team}
          onOpenBot={onOpenBot}
        />
        {bot.projectId && (
          <QuickOpen
            projectId={bot.projectId}
            open={quickOpen}
            onOpenChange={setQuickOpen}
            onOpenFile={(f) => {
              setPane("sandbox");
              setSurfaceAsk({ kind: "files", at: Date.now(), file: f });
            }}
            onSurface={(kind, onMac) => {
              setPane("sandbox");
              setSurfaceAsk({ kind, at: Date.now(), onMac });
            }}
            onRun={(r) => runCommands([{ repo: r.repo, command: r.command, label: r.name }])}
            hasSandbox={(projectSandboxes.data ?? []).some((s) => s.status === "running" && !s.archived)}
            conversations={bot.conversations ?? undefined}
            activeConversation={conversationId}
            onPickConversation={bot.conversations ? onPickConversation : undefined}
            onNewConversation={bot.conversations ? () => conversationActions.create.mutate() : undefined}
          />
        )}
        {bot.projectId && (pinCard || cardOpen) && (
          <ProjectCard
            projectId={bot.projectId}
            pinned={pinCard}
            onClose={() => setCardOpen(false)}
            onRun={runCommands}
            onOpenProcess={(p) => openProcesses([p])}
            onOpenSurface={(kind) => {
              setPane("sandbox");
              setSurfaceAsk({ kind, at: Date.now() });
            }}
          />
        )}
        </div>
        )}
        {bot.projectId && shownPane === "sandbox" && (
          <div className={narrow ? "fixed inset-0 z-40 flex bg-background *:w-full! *:border-l-0!" : "contents"}>
          <ProjectSandboxPanel
            projectId={bot.projectId}
            followSandboxId={conversation?.sandboxId ?? null}
            open={surfaceAsk}
            bot={bot}
            expanded={sandboxExpanded}
            onExpand={setSandboxExpanded}
            onClose={() => {
              setPane("none");
              setSandboxExpanded(false);
            }}
          />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <BotChat
        bot={bot}
        feed={feed}
        firstUnreadId={firstUnreadId}
        onBack={onBack}
        compact={narrow}
        panelOpen={panelOpen}
        onTogglePanel={togglePanel}
        dockMode={dockMode}
        onDockMode={(mode) => anchorScreen(dockMode === mode ? "off" : mode)}
        onOpenComputer={(takeControl) => {
          // "Take control of the computer" in the chat means exactly that — it
          // is the step people forget, so the button does it for them.
          if (takeControl) control.take();
          // The anchored screen to the right is already the big one.
          if (dockMode !== "right") setComputerOpen(true);
        }}
        onChange={refresh}
        team={team}
        onOpenBot={onOpenBot}
      />
      {/* The right column has two faces when the screen is anchored there: the
          screen, and the bot's details. Details does not unanchor the screen —
          it swaps what the column shows, and either side hands it back. */}
      {dockMode === "right" && !panelOpen && (
        <ComputerDock
          bot={bot}
          feed={feed}
          control={control}
          width={dockWidth}
          onWidth={setDockWidth}
          onExpand={() => {
            // Same screen, bigger frame: control and the session stay as they are.
            setDockMode("off");
            writeJson(BOTS_KEYS.dock, rememberDockMode(readJson(BOTS_KEYS.dock, {}), bot.id, "off"));
            setComputerOpen(true);
          }}
          onShowDetails={() => showPanel(true)}
          onClose={() => anchorScreen("off")}
          onHandBack={onHandBack}
          onStart={() => start.mutate()}
          onStop={() => stop.mutate()}
          onRestart={() => restart.mutate()}
          busy={start.isPending || stop.isPending || restart.isPending}
        />
      )}
      {panelOpen && (
        <div
          className={cn(
            narrow
              ? "fixed inset-0 z-40 flex bg-background"
              : "absolute inset-y-0 right-0 z-20 flex shadow-2xl xl:static xl:shadow-none",
          )}
        >
          <BotPanel
            bot={bot}
            feed={feed}
            fill={narrow}
            width={panelWidth}
            onWidth={setPanelWidth}
            screenAnchored={dockMode === "panel"}
            onShowScreen={dockMode === "right" ? () => showPanel(false) : undefined}
            onClose={togglePanel}
            onOpenComputer={(takeControl) => {
              if (takeControl) control.take();
              setComputerOpen(true);
            }}
            onOpenBot={onOpenBot}
            onDeleted={onDeleted}
          />
        </div>
      )}
      <ComputerDialog
        open={computerOpen && dockMode !== "right"}
        onOpenChange={setComputerOpen}
        // A phone has nowhere to anchor it (the dock is off there).
        onDock={narrow ? undefined : anchorScreen}
        bot={bot}
        feed={feed}
        control={control}
        onHandBack={onHandBack}
        onStart={() => start.mutate()}
        onStop={() => stop.mutate()}
        onRestart={() => restart.mutate()}
        busy={start.isPending || stop.isPending || restart.isPending}
      />
    </div>
  );
}
