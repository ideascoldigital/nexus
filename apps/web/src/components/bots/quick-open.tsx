"use client";

// ⌘P in a project's chat: the editor's quick open. Letters find a file in the
// project's repositories on this Mac (lib/quick-open ranks them); a `>` first
// lists commands — a terminal, a panel surface, a runnable, a conversation.
// Opening a file opens it in the panel beside the chat.

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  FileText,
  Folder,
  GitPullRequest,
  Globe,
  ListTodo,
  MessageSquare,
  Play,
  Plus,
  ScrollText,
  Settings,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";

import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useT } from "@/i18n/provider";
import type { Runnable } from "@/lib/runnables";
import { parseQuickQuery, pushRecent, rankFiles, recentKey, scorePath, type RecentFile } from "@/lib/quick-open";
import { cn } from "@/lib/utils";
import type { BotConversation } from "@/services/bots";

import type { SurfaceKind } from "./project-sandbox-panel";
import { conversationTitle } from "./project-conversations";

type RepoFiles = { repo: string; files: string[]; capped: boolean };

async function loadFiles(projectId: string): Promise<RepoFiles[]> {
  const base = `/api/projects/${projectId}/files`;
  const res = await fetch(base);
  if (!res.ok) return [];
  const { repos } = (await res.json()) as { repos: { name: string }[] };
  return Promise.all(
    repos.map(async (r) => {
      const got = await fetch(`${base}?repo=${encodeURIComponent(r.name)}&all=1`);
      if (!got.ok) return { repo: r.name, files: [], capped: false };
      const body = (await got.json()) as { files: string[]; capped: boolean };
      return { repo: r.name, files: body.files, capped: body.capped };
    }),
  );
}

function readRecent(projectId: string): RecentFile[] {
  try {
    return JSON.parse(window.localStorage.getItem(recentKey(projectId)) ?? "[]") as RecentFile[];
  } catch {
    return [];
  }
}

/** Remember a file opened from anywhere in the panel, for ⌘P's empty list. */
export function rememberRecentFile(projectId: string, f: RecentFile) {
  try {
    window.localStorage.setItem(recentKey(projectId), JSON.stringify(pushRecent(readRecent(projectId), f)));
  } catch {
    // blocked storage: no recent list
  }
}

/** A path with its matched letters bold: the name first, then its folder, muted. */
function PathLabel({ path, positions, repo }: { path: string; positions: number[]; repo: string | null }) {
  const slash = path.lastIndexOf("/");
  const hit = new Set(positions);
  const marked = (from: number, to: number) =>
    [...path.slice(from, to)].map((ch, k) => (
      <span key={from + k} className={hit.has(from + k) ? "font-semibold text-foreground" : undefined}>
        {ch}
      </span>
    ));
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-2">
      <span className="shrink-0 text-foreground/90">{marked(slash + 1, path.length)}</span>
      <span className="truncate text-[12px] text-muted-foreground">
        {repo && <span>{repo}</span>}
        {repo && slash > 0 && " · "}
        {slash > 0 && marked(0, slash)}
      </span>
    </span>
  );
}

type Cmd = { id: string; label: string; icon: LucideIcon; run: () => void };

export function QuickOpen({
  projectId,
  open,
  onOpenChange,
  onOpenFile,
  onSurface,
  onRun,
  hasSandbox,
  conversations,
  activeConversation,
  onPickConversation,
  onNewConversation,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenFile: (f: RecentFile) => void;
  onSurface: (kind: SurfaceKind, onMac?: boolean) => void;
  onRun: (r: Runnable) => void;
  /** A sandbox is up: a terminal can open in it. */
  hasSandbox: boolean;
  conversations?: BotConversation[];
  activeConversation?: string | null;
  onPickConversation?: (id: string) => void;
  onNewConversation?: () => void;
}) {
  const t = useT("bots");
  const tp = useT("botPanel");
  const [raw, setRaw] = useState("");
  const [recent, setRecent] = useState<RecentFile[]>([]);
  useEffect(() => {
    if (!open) return;
    // Fresh each time it opens: the list may have grown since, from the panel.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- storage is read once the dialog opens
    setRecent(readRecent(projectId));
    setRaw("");
  }, [open, projectId]);

  const files = useQuery({
    queryKey: ["quick-open-files", projectId],
    queryFn: () => loadFiles(projectId),
    enabled: open,
    staleTime: 30_000,
  });
  const runnables = useQuery({
    queryKey: ["project-runnables", projectId],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/runnables`);
      return res.ok ? ((await res.json()) as Runnable[]) : [];
    },
    enabled: open,
    staleTime: 30_000,
  });

  const { mode, query } = parseQuickQuery(raw);
  const repos = useMemo(() => files.data ?? [], [files.data]);
  const multiRepo = repos.length > 1;

  const hits = useMemo(
    () => (mode === "files" && query ? rankFiles(repos, query, 60) : []),
    [mode, query, repos],
  );
  // Empty: the files opened lately that are still there.
  const recentHits = useMemo(() => {
    if (mode !== "files" || query) return [];
    const known = new Map(repos.map((r) => [r.repo, new Set(r.files)]));
    return recent.filter((f) => !files.data || known.get(f.repo)?.has(f.path));
  }, [mode, query, recent, repos, files.data]);

  const commands = useMemo<Cmd[]>(() => {
    const list: Cmd[] = [
      { id: "term-mac", label: t("quickOpenTerminalMac"), icon: SquareTerminal, run: () => onSurface("terminal", true) },
    ];
    if (hasSandbox) list.push({ id: "term-sandbox", label: t("quickOpenTerminalSandbox"), icon: SquareTerminal, run: () => onSurface("terminal") });
    const surfaces: [SurfaceKind, Parameters<typeof tp>[0], LucideIcon][] = [
      ["files", "surfaceFiles", Folder],
      ["preview", "surfacePreview", Globe],
      ["processes", "processesTitle", Activity],
      ["prs", "surfacePullRequests", GitPullRequest],
      ["tasks", "todosTitle", ListTodo],
      ["log", "setupLog", ScrollText],
      ["settings", "surfaceSettings", Settings],
    ];
    for (const [kind, key, icon] of surfaces) list.push({ id: `surface-${kind}`, label: t("quickOpenShow", { name: tp(key) }), icon, run: () => onSurface(kind) });
    for (const r of runnables.data ?? []) {
      list.push({
        id: `run-${r.repo}-${r.name}`,
        label: t("quickOpenRun", { name: multiRepo ? `${r.name} · ${r.repo}` : r.name }),
        icon: Play,
        run: () => onRun(r),
      });
    }
    if (onNewConversation) list.push({ id: "conv-new", label: t("conversationsNew"), icon: Plus, run: onNewConversation });
    if (onPickConversation) {
      for (const c of conversations ?? []) {
        if (c.settledAt || c.id === activeConversation) continue;
        list.push({ id: `conv-${c.id}`, label: t("quickOpenGoTo", { title: conversationTitle(c, t) }), icon: MessageSquare, run: () => onPickConversation(c.id) });
      }
    }
    return list;
  }, [t, tp, hasSandbox, onSurface, runnables.data, multiRepo, onRun, onNewConversation, onPickConversation, conversations, activeConversation]);

  const shownCommands = useMemo(() => {
    if (mode !== "commands") return [];
    if (!query) return commands.map((c) => ({ c, positions: [] as number[] }));
    return commands
      .map((c) => ({ c, m: scorePath(c.label, query) }))
      .filter((x) => x.m)
      .sort((a, b) => b.m!.score - a.m!.score)
      .map((x) => ({ c: x.c, positions: x.m!.positions }));
  }, [mode, query, commands]);

  const close = () => onOpenChange(false);
  const openFile = (f: RecentFile) => {
    rememberRecentFile(projectId, f);
    close();
    onOpenFile(f);
  };
  const capped = repos.find((r) => r.capped);

  const fileRow = (f: RecentFile, positions: number[]) => (
    <CommandItem key={`${f.repo}\u0000${f.path}`} value={`${f.repo}\u0000${f.path}`} onSelect={() => openFile(f)} className="gap-2.5">
      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
      <PathLabel path={f.path} positions={positions} repo={multiRepo ? f.repo : null} />
    </CommandItem>
  );

  const empty =
    mode === "commands"
      ? t("quickOpenNothing")
      : files.isLoading
        ? t("quickOpenLoading")
        : repos.length === 0
          ? t("quickOpenNoRepos")
          : query
            ? t("quickOpenNothing")
            : t("quickOpenEmptyHint");

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("quickOpenTitle")}
      description={t("quickOpenDescription")}
      className="sm:max-w-2xl"
    >
      {/* Ranked here (lib/quick-open), not by cmdk: its filter does not know paths. */}
      <Command shouldFilter={false}>
        <CommandInput
          value={raw}
          onValueChange={setRaw}
          placeholder={mode === "commands" ? t("quickOpenCommandsPlaceholder") : t("quickOpenPlaceholder")}
        />
        <CommandList className="max-h-[min(60vh,420px)]">
          <CommandEmpty>{empty}</CommandEmpty>
          {recentHits.length > 0 && (
            <CommandGroup heading={t("quickOpenRecent")}>{recentHits.map((f) => fileRow(f, []))}</CommandGroup>
          )}
          {hits.length > 0 && (
            <CommandGroup heading={t("quickOpenFiles")}>{hits.map((h) => fileRow(h, h.positions))}</CommandGroup>
          )}
          {shownCommands.length > 0 && (
            <CommandGroup heading={t("quickOpenCommands")}>
              {shownCommands.map(({ c, positions }) => (
                <CommandItem
                  key={c.id}
                  value={c.id}
                  onSelect={() => {
                    close();
                    c.run();
                  }}
                  className="gap-2.5"
                >
                  <c.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {[...c.label].map((ch, i) => (
                      <span key={i} className={cn(positions.includes(i) && "font-semibold text-foreground")}>
                        {ch}
                      </span>
                    ))}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
        {mode === "files" && capped && (
          <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">{t("quickOpenCapped", { repo: capped.repo })}</p>
        )}
      </Command>
    </CommandDialog>
  );
}
