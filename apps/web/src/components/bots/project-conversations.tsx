"use client";

// A project chat's conversations (spec 44): the list — dots, groups, Done —
// opened from the ▾ next to the chat's name, and the place chip in the
// composer. The inbox shows the project as one row, never its conversations.

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, Check, CheckCheck, Cloud, Laptop, Link2, MessagesSquare, MonitorPlay, ChevronDown, ChevronRight, FolderInput, MoreHorizontal, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import type { ConversationState } from "@/lib/bot-conversations";
import { botLink } from "@/lib/bot-handoffs";
import { BOTS_KEYS } from "@/lib/bot-layout";
import { copyText } from "@/lib/clipboard";
import { isPlaceKind, samePlace, type Place, type PlaceOption, type Unavailable } from "@/lib/conversation-places";
import { cn } from "@/lib/utils";
import {
  createConversation,
  deleteConversation,
  getPlaces,
  setDefaultPlace,
  settleFinishedConversations,
  updateConversation,
  type BotConversation,
  type BotListItem,
} from "@/services/bots";

type T = Translator<"bots">;

/** The parts of a menu, so one list of entries serves the ⋯ dropdown and the right-click menu. */
type MenuKit = {
  Item: React.ComponentType<React.ComponentProps<typeof DropdownMenuItem> & { variant?: "default" | "destructive" }>;
  Separator: React.ComponentType;
  Sub: typeof DropdownMenuSub;
  SubTrigger: typeof DropdownMenuSubTrigger;
  SubContent: typeof DropdownMenuSubContent;
};
const DROPDOWN_KIT: MenuKit = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
};
const CONTEXT_KIT: MenuKit = {
  Item: ContextMenuItem as MenuKit["Item"],
  Separator: ContextMenuSeparator as MenuKit["Separator"],
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
};

/** Its title; untitled, "New conversation" until its first message names it, "First conversation" for a migrated chat. */
export const conversationTitle = (c: Pick<BotConversation, "title" | "runs">, t: T) =>
  c.title ?? (c.runs === 0 ? t("conversationsNew") : t("conversationsUntitled"));

/** What is going on in a project's conversations, in one line; null when nothing is ("1 open" says nothing). */
export function conversationsActivity(conversations: BotConversation[], t: T, activeId: string | null = null): string | null {
  const open = conversations.filter((c) => !c.settledAt);
  const working = open.filter((c) => c.state === "working").length;
  // The one on screen is being read: it waits for no one.
  const waiting = open.filter((c) => c.id !== activeId && (c.state === "waiting" || c.state === "unread")).length;
  const parts = [
    working ? t("conversationsWorking", { count: working }) : null,
    waiting ? t("conversationsWaiting", { count: waiting }) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** The same, or how many are open when nothing is going on: the bot's hover card. */
export function conversationsSummary(conversations: BotConversation[], t: T): string {
  return conversationsActivity(conversations, t) ?? t("conversationsOpen", { count: conversations.filter((c) => !c.settledAt).length });
}

/** Anything in it you have not looked at, the one on screen aside. */
export function conversationsNeedYou(conversations: BotConversation[], activeId: string | null): boolean {
  return conversations.some((c) => !c.settledAt && c.id !== activeId && (c.state === "waiting" || c.state === "unread"));
}

const DOT: Record<ConversationState, string> = {
  working: "bg-sky-500 animate-pulse",
  waiting: "bg-amber-400",
  unread: "bg-emerald-400",
  quiet: "bg-muted-foreground/35",
};
const STATE_LABEL: Record<ConversationState, Parameters<T>[0]> = {
  working: "conversationsStateWorking",
  waiting: "conversationsStateWaiting",
  unread: "conversationsStateUnread",
  quiet: "conversationsStateQuiet",
};

export function useConversationActions(bot: BotListItem, onPick: (id: string) => void) {
  const t = useT("bots");
  const qc = useQueryClient();
  const { toast } = useToast();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["bots"] });
    void qc.invalidateQueries({ queryKey: ["bot-feed", bot.id] });
  };
  const failed = (err: unknown) =>
    toast({ title: t("conversationsFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" });
  const update = useMutation({
    mutationFn: (o: { id: string; input: Parameters<typeof updateConversation>[2] }) => updateConversation(bot.id, o.id, o.input),
    onSuccess: refresh,
    onError: failed,
  });
  const settle = (c: BotConversation) =>
    update.mutate(
      { id: c.id, input: { settled: true } },
      {
        onSuccess: (res) =>
          toast({
            title: t("conversationsSettled", { title: conversationTitle(c, t) }),
            description: res.worktreeKept ? t("conversationsWorktreeKept") : undefined,
            action: (
              <ToastAction altText={t("conversationsUndo")} onClick={() => update.mutate({ id: c.id, input: { settled: false } })}>
                {t("conversationsUndo")}
              </ToastAction>
            ),
          }),
      },
    );
  const settleFinished = useMutation({
    mutationFn: () => settleFinishedConversations(bot.id),
    onSuccess: ({ settled }) => {
      refresh();
      toast({
        title: settled.length ? t("conversationsSettledMany", { count: settled.length }) : t("conversationsNothingFinished"),
        action: settled.length ? (
          <ToastAction
            altText={t("conversationsUndo")}
            onClick={() =>
              void Promise.all(settled.map((id) => updateConversation(bot.id, id, { settled: false }))).then(refresh, failed)
            }
          >
            {t("conversationsUndo")}
          </ToastAction>
        ) : undefined,
      });
    },
    onError: failed,
  });
  const create = useMutation({
    mutationFn: () => createConversation(bot.id),
    onSuccess: ({ id }) => {
      refresh();
      onPick(id);
    },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteConversation(bot.id, id),
    onSuccess: refresh,
    onError: failed,
  });
  return { update, settle, settleFinished, create, remove };
}

/** A name, asked for in a small dialog: renaming a conversation, or a new group. */
function NameDialog({
  open,
  title,
  initial,
  onSave,
  onClose,
}: {
  open: boolean;
  title: string;
  initial: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const tc = useT("common");
  const [name, setName] = useState(initial);
  const trimmed = name.trim();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed) onSave(trimmed);
            onClose();
          }}
        >
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!trimmed}>
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A project's conversations, in the ▾ beside the chat's name: the open ones
 * (no group first, then each group), then Done, folded by default; and a row
 * to start a new one, with ✓✓ beside it.
 */
export function ConversationList({
  bot,
  conversations,
  activeId,
  onPick,
  toggled,
  onToggleGroup,
  className,
  listClassName,
}: {
  bot: BotListItem;
  conversations: BotConversation[];
  activeId: string | null;
  onPick: (id: string) => void;
  /** Group keys whose fold the viewer flipped from its default. */
  toggled: string[];
  onToggleGroup: (key: string) => void;
  className?: string;
  /** Around the conversations only, so a long list scrolls under a fixed "New conversation". */
  listClassName?: string;
}) {
  const t = useT("bots");
  const { toast } = useToast();
  const actions = useConversationActions(bot, onPick);
  // Pasted into any chat, it names this conversation: a bot can write to it (bot-handoffs.ts).
  const copyLink = (c: BotConversation) =>
    copyText(botLink(bot.id, c.id)).then(
      () => toast({ title: t("conversationsLinkCopied"), description: t("conversationsLinkCopiedBody") }),
      (err) => toast({ title: t("conversationsFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
    );
  const [renaming, setRenaming] = useState<BotConversation | null>(null);
  const [grouping, setGrouping] = useState<BotConversation | null>(null);
  const [deleting, setDeleting] = useState<BotConversation | null>(null);

  const open = conversations.filter((c) => !c.settledAt);
  const done = conversations.filter((c) => c.settledAt);
  const groups = [...new Set(open.flatMap((c) => (c.groupName ? [c.groupName] : [])))].sort((a, b) => a.localeCompare(b));
  const allGroups = [...new Set(conversations.flatMap((c) => (c.groupName ? [c.groupName] : [])))].sort((a, b) =>
    a.localeCompare(b),
  );
  const finished = open.some((c) => c.runs > 0 && (c.state === "unread" || c.state === "quiet"));

  // The same entries behind ⋯ and behind a right-click: in the desktop app a
  // right-click would otherwise show the WebView's own (Back / Reload) menu.
  const menuItems = (c: BotConversation, K: MenuKit) => (
    <>
      <K.Item onClick={() => setRenaming(c)}>
        <Pencil />
        {t("conversationsRename")}
      </K.Item>
      <K.Item onClick={() => void copyLink(c)}>
        <Link2 />
        {t("conversationsCopyLink")}
      </K.Item>
      <K.Item onClick={() => (c.settledAt ? actions.update.mutate({ id: c.id, input: { settled: false } }) : actions.settle(c))}>
        {c.settledAt ? <RotateCcw /> : <Check />}
        {c.settledAt ? t("conversationsReopen") : t("conversationsMarkDone")}
      </K.Item>
      <K.Sub>
        <K.SubTrigger>
          <FolderInput />
          {t("conversationsMoveTo")}
        </K.SubTrigger>
        <K.SubContent className="w-48">
          {allGroups.map((g) => (
            <K.Item key={g} onClick={() => actions.update.mutate({ id: c.id, input: { groupName: g } })}>
              <span className="flex-1 truncate">{g}</span>
              {c.groupName === g && <Check className="h-3.5 w-3.5" />}
            </K.Item>
          ))}
          <K.Item onClick={() => actions.update.mutate({ id: c.id, input: { groupName: null } })}>
            <span className="flex-1">{t("conversationsNoGroup")}</span>
            {!c.groupName && <Check className="h-3.5 w-3.5" />}
          </K.Item>
          <K.Separator />
          <K.Item onClick={() => setGrouping(c)}>
            <Plus />
            {t("conversationsNewGroup")}
          </K.Item>
        </K.SubContent>
      </K.Sub>
      <K.Separator />
      <K.Item variant="destructive" onClick={() => setDeleting(c)}>
        <Trash2 />
        {t("conversationsDelete")}
      </K.Item>
    </>
  );

  const row = (c: BotConversation) => (
    <ContextMenu key={c.id}>
      <ContextMenuTrigger render={rowBody(c)} />
      <ContextMenuContent className="w-56">{menuItems(c, CONTEXT_KIT)}</ContextMenuContent>
    </ContextMenu>
  );

  const rowBody = (c: BotConversation) => (
    <div
      className={cn(
        "group/conv flex items-center gap-2 rounded-lg py-1 pr-1 pl-2 text-[12.5px] transition-colors",
        c.id === activeId ? "bg-accent text-foreground" : "text-foreground/80 hover:bg-accent/50",
      )}
    >
      <button type="button" onClick={() => onPick(c.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <span
          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", c.settledAt ? DOT.quiet : DOT[c.state])}
          title={t(STATE_LABEL[c.settledAt ? "quiet" : c.state])}
        />
        <span className={cn("truncate", c.settledAt && "text-muted-foreground line-through decoration-muted-foreground/40")}>
          {conversationTitle(c, t)}
        </span>
      </button>
      <span className="flex shrink-0 items-center opacity-0 transition-opacity group-hover/conv:opacity-100 has-[[data-popup-open]]:opacity-100">
        <button
          type="button"
          onClick={() => (c.settledAt ? actions.update.mutate({ id: c.id, input: { settled: false } }) : actions.settle(c))}
          title={c.settledAt ? t("conversationsReopen") : t("conversationsMarkDone")}
          aria-label={c.settledAt ? t("conversationsReopen") : t("conversationsMarkDone")}
          className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {c.settledAt ? <RotateCcw className="h-3 w-3" /> : <Check className="h-3 w-3" />}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                title={t("conversationsMore")}
                aria-label={t("conversationsMore")}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              />
            }
          >
            <MoreHorizontal className="h-3 w-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {menuItems(c, DROPDOWN_KIT)}
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  );

  const heading = (key: string, label: string, count: number, closed: boolean) => (
    <button
      type="button"
      onClick={() => onToggleGroup(key)}
      className="flex w-full items-center gap-1 px-2 pt-2 pb-0.5 text-left text-[10px] font-semibold tracking-[0.08em] text-muted-foreground uppercase hover:text-foreground"
    >
      <ChevronRight className={cn("h-3 w-3 shrink-0 transition-transform", !closed && "rotate-90")} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="tabular-nums">{count}</span>
    </button>
  );

  const isClosed = (key: string, byDefault: boolean) => byDefault !== toggled.includes(key);
  const doneKey = `${bot.id}:done`;

  return (
    <div className={className}>
      <div className={listClassName}>
      {open.filter((c) => !c.groupName).map(row)}
      {groups.map((g) => {
        const key = `${bot.id}:g:${g}`;
        const closed = isClosed(key, false);
        const items = open.filter((c) => c.groupName === g);
        return (
          <div key={key}>
            {heading(key, g, items.length, closed)}
            {!closed && items.map(row)}
          </div>
        );
      })}
      {done.length > 0 && (
        <div>
          {heading(doneKey, t("conversationsDone"), done.length, isClosed(doneKey, true))}
          {!isClosed(doneKey, true) && done.map(row)}
        </div>
      )}
      </div>
      <div className="flex items-center gap-1 pt-0.5">
        <button
          type="button"
          disabled={actions.create.isPending}
          onClick={() => actions.create.mutate()}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg py-1 pl-2 text-left text-[12px] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
        >
          <Plus className="h-3 w-3 shrink-0" />
          <span className="truncate">{t("conversationsNew")}</span>
        </button>
        {finished && (
          <button
            type="button"
            disabled={actions.settleFinished.isPending}
            onClick={() => actions.settleFinished.mutate()}
            title={t("conversationsSettleFinished")}
            aria-label={t("conversationsSettleFinished")}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <CheckCheck className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {renaming && (
        <NameDialog
          open
          title={t("conversationsRenamePrompt")}
          initial={conversationTitle(renaming, t)}
          onSave={(title) => actions.update.mutate({ id: renaming.id, input: { title } })}
          onClose={() => setRenaming(null)}
        />
      )}
      {grouping && (
        <NameDialog
          open
          title={t("conversationsNewGroupPrompt")}
          initial=""
          onSave={(groupName) => actions.update.mutate({ id: grouping.id, input: { groupName } })}
          onClose={() => setGrouping(null)}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t("conversationsDeleteTitle")}
        description={t("conversationsDeleteBody")}
        confirmLabel={t("conversationsDelete")}
        onConfirm={() => {
          if (deleting) actions.remove.mutate(deleting.id);
          setDeleting(null);
        }}
      />
    </div>
  );
}

/** Group keys whose fold the viewer flipped, kept per device. Read after mount, so the first render matches the server's. */
function useToggledGroups(): [string[], (key: string) => void] {
  const [toggled, setToggled] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(BOTS_KEYS.conversationGroupsClosed);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- stored value lands after the first render on purpose
      if (raw) setToggled(JSON.parse(raw) as string[]);
    } catch {
      // blocked storage: groups start at their defaults
    }
  }, []);
  const toggle = (key: string) =>
    setToggled((prev) => {
      const next = prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key];
      try {
        window.localStorage.setItem(BOTS_KEYS.conversationGroupsClosed, JSON.stringify(next));
      } catch {
        // blocked storage: the fold just is not remembered
      }
      return next;
    });
  return [toggled, toggle];
}

/**
 * "Conversations", beside Details in a project chat's header: every
 * conversation, with what each one can do. A dot on it says another
 * conversation needs you.
 */
export function ConversationSwitcher({
  bot,
  conversations,
  activeId,
  onPick,
  compact = false,
}: {
  bot: BotListItem;
  conversations: BotConversation[];
  activeId: string | null;
  onPick: (id: string) => void;
  /** A phone: the icon only. */
  compact?: boolean;
}) {
  const t = useT("bots");
  const [open, setOpen] = useState(false);
  const [toggled, toggleGroup] = useToggledGroups();
  const needYou = conversationsNeedYou(conversations, activeId);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="secondary"
            size={compact ? "icon-sm" : "sm"}
            className={cn("relative rounded-full", !compact && "px-3")}
            title={t("conversationsSwitch")}
            aria-label={t("conversationsSwitch")}
          />
        }
      >
        <MessagesSquare className="h-3.5 w-3.5" />
        {!compact && t("conversationsButton")}
        {needYou && (
          <span
            className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-sky-500 ring-2 ring-background"
            aria-label={t("inboxUnread")}
          />
        )}
      </PopoverTrigger>
      {/* Kept mounted: rename and delete open dialogs that outlive the popover. */}
      <PopoverContent keepMounted align="end" className="w-80 gap-0 p-1.5">
        <ConversationList
          bot={bot}
          conversations={conversations}
          activeId={activeId}
          onPick={(id) => {
            setOpen(false);
            onPick(id);
          }}
          toggled={toggled}
          onToggleGroup={toggleGroup}
          // Ten rows of 28px, then it scrolls.
          listClassName="max-h-[280px] overflow-y-auto overscroll-contain"
        />
      </PopoverContent>
    </Popover>
  );
}

// ---- Where it works (phase 2) ---------------------------------------------------------

const UNAVAILABLE: Record<Unavailable, Parameters<T>[0]> = {
  needsDocker: "placeNeedsDocker",
  notAnswering: "placeNotAnswering",
  needsKey: "placeNeedsKey",
  needsTerraform: "placeNeedsTerraform",
};

function placeName(p: Pick<PlaceOption, "kind" | "endpointId" | "label">, t: T): string {
  if (p.kind === "host") return t("placeHost");
  if (p.kind === "computer") return t("placeScreen");
  if (p.kind === "sandbox" && !p.endpointId) return t("placeSandbox");
  return p.label;
}

function PlaceIcon({ kind, className }: { kind: string; className?: string }) {
  const Icon = kind === "host" ? Laptop : kind === "sandbox" ? Box : kind === "computer" ? MonitorPlay : Cloud;
  return <Icon className={cn("h-3.5 w-3.5 shrink-0", className)} />;
}

/**
 * The composer's place chip: where this conversation works. Its menu moves it
 * (it keeps what was said) and makes a place the default for new ones.
 */
export function PlaceChip({ bot, conversation }: { bot: BotListItem; conversation: BotConversation }) {
  const t = useT("bots");
  const qc = useQueryClient();
  const { toast } = useToast();
  const places = useQuery({ queryKey: ["bot-places", bot.id], queryFn: () => getPlaces(bot.id), staleTime: 60_000 });
  const current: Place = {
    kind: isPlaceKind(conversation.place) ? conversation.place : "host",
    endpointId: conversation.place === "sandbox" ? conversation.dockerEndpointId : null,
  };
  const options = places.data?.options ?? [];
  const fallback = places.data?.default ?? null;
  const shown = options.find((o) => samePlace(o, current));
  const label = shown ? placeName(shown, t) : placeName({ ...current, label: t("placeSandbox") }, t);
  const busy = conversation.state === "working";

  const move = useMutation({
    mutationFn: (to: PlaceOption) => updateConversation(bot.id, conversation.id, { place: { kind: to.kind, endpointId: to.endpointId } }),
    onSuccess: (_res, to) => {
      qc.invalidateQueries({ queryKey: ["bots"] });
      qc.invalidateQueries({ queryKey: ["bot-feed", bot.id] });
      toast({ title: t("placeMoved", { place: placeName(to, t) }) });
    },
    onError: (err) => toast({ title: t("placeMoveFailed"), description: (err as Error).message, variant: "destructive" }),
  });
  const makeDefault = useMutation({
    mutationFn: () => setDefaultPlace(bot.id, current),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bot-places", bot.id] });
      toast({ title: t("placeDefaultSaved", { place: label }) });
    },
    onError: (err) => toast({ title: t("conversationsFailed"), description: (err as Error).message, variant: "destructive" }),
  });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            disabled={busy || move.isPending}
            title={busy ? t("placeBusy") : t("placeTitle")}
            aria-label={`${t("placeTitle")}: ${label}`}
            className={cn(
              "flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition-colors hover:bg-accent hover:text-foreground disabled:opacity-60",
              conversation.runs === 0 ? "text-muted-foreground/70" : "text-muted-foreground",
            )}
          />
        }
      >
        <PlaceIcon kind={current.kind} />
        <span className="max-w-[120px] truncate">{label}</span>
        <ChevronDown className="h-3 w-3 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {options.map((o) => {
          const isCurrent = samePlace(o, current);
          const isDefault = fallback ? samePlace(o, fallback) : false;
          return (
            <DropdownMenuItem
              key={`${o.kind}:${o.endpointId ?? ""}`}
              disabled={Boolean(o.unavailable) || isCurrent}
              onClick={() => move.mutate(o)}
            >
              <PlaceIcon kind={o.kind} />
              <span className="min-w-0 flex-1 truncate">
                {placeName(o, t)}
                {isDefault && <span className="text-muted-foreground"> · {t("placeDefault")}</span>}
              </span>
              {o.unavailable ? (
                <span className="text-[11px] text-muted-foreground">{t(UNAVAILABLE[o.unavailable])}</span>
              ) : o.paid ? (
                <span className="text-[11px] text-amber-600 dark:text-amber-400">{t("placePaid")}</span>
              ) : null}
              {isCurrent && <Check className="h-3.5 w-3.5" />}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!fallback || samePlace(current, fallback) || makeDefault.isPending} onClick={() => makeDefault.mutate()}>
          {t("placeMakeDefault")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
