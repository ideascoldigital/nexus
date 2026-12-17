"use client";

// The right-hand panel of a project chat (spec 39) — what the computer is to
// an assistant — laid out as surfaces in tabs: terminals, files and the
// app's preview, on this Mac (the project's own folder, no sandbox needed) or
// inside its sandbox, and the sandbox's setup log. "+" (or T, F, L, P with the
// panel focused) opens one; an empty panel lists them. While the sandbox boots
// it opens on its setup log, and adds a terminal once the machine is running.
// Its left edge drags to resize it; the width is remembered per viewer.

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import {
  Activity,
  File as FileIcon,
  GitPullRequest,
  Globe,
  Laptop,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  ScrollText,
  Settings,
  ListTodo,
  SquareTerminal,
  X,
} from "lucide-react";

import { FileApart, FileGlyph, FilesSurface, type FileRef } from "@/components/bots/files-surface";
import { startLocalProcesses, tailCommand, type LocalProcessView } from "@/components/bots/local-processes-strip";
import { PreviewSurface } from "@/components/bots/preview-surface";
import { ProcessesSurface } from "@/components/bots/processes-surface";
import { ProjectDetailsPanel } from "@/components/bots/project-details-panel";
import { ProjectTodos } from "@/components/bots/project-todos";
import { TerminalPanes } from "@/components/bots/terminal-panes";
import { PullRequestsSurface } from "@/components/bots/pull-requests-surface";
import { Button } from "@/components/ui/button";
import { ResizeHandle } from "@/components/ui/resize-handle";
import { SimpleSelect } from "@/components/ui/simple-select";
import { useToast } from "@/hooks/use-toast";
import { BOTS_KEYS, clampDockWidth, PROJECT_PANEL_DEFAULT_WIDTH } from "@/lib/bot-layout";
import type { BotShape } from "@/lib/bot-shapes";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { dockerTerminalTarget } from "@/lib/terminal-target";
import { endTerminalSession } from "@/components/terminal/terminal-sessions";
import { newSessionId, readPanelMemory, writePanelMemory } from "@/lib/panel-memory";
import { paneLeaves, removePane, splitPane, tabPanes, type PaneLeaf, type PaneNode } from "@/lib/panel-panes";
import { cn } from "@/lib/utils";
import { getSandboxes, type SandboxSummary } from "@/services/sandbox";

// xterm touches `window` at import: client only.
const RealTerminal = dynamic(() => import("@/components/terminal/real-terminal").then((m) => m.RealTerminal), {
  ssr: false,
});

export type SurfaceKind = "terminal" | "files" | "log" | "preview" | "processes" | "prs" | "tasks" | "settings";
/** Kept for the chat header's "Sandbox ▾" menu, which opens one of these. */
export type SandboxTab = "terminal" | "log";

const SURFACES: { kind: SurfaceKind; label: string; key: string; icon: typeof SquareTerminal }[] = [
  { kind: "terminal", label: "Terminal", key: "T", icon: SquareTerminal },
  { kind: "files", label: "Files", key: "F", icon: FileIcon },
  { kind: "log", label: "Setup log", key: "L", icon: ScrollText },
  { kind: "preview", label: "Preview", key: "P", icon: Globe },
  { kind: "processes", label: "Processes", key: "O", icon: Activity },
  { kind: "prs", label: "Pull requests", key: "R", icon: GitPullRequest },
  { kind: "tasks", label: "Tasks", key: "K", icon: ListTodo },
  { kind: "settings", label: "Settings", key: "S", icon: Settings },
];

/** A terminal keeps the place it opened in: this Mac or the sandbox. */
type Tab = {
  id: string;
  /** "file": one file opened apart from the Files surface. */
  kind: SurfaceKind | "file";
  n: number;
  cwd?: string;
  local?: boolean;
  /** Typed into the terminal once it is up (a Run from the chat), and its tab's name. */
  command?: string;
  title?: string;
  /** A terminal's shell, which outlives the panel until the tab is closed (lib/panel-memory). */
  session?: string;
  file?: { source: "local" | "sandbox"; sandboxId?: string; root: string; path: string };
  /** A terminal split into panes, each its own shell (lib/panel-panes); absent while it is one. */
  panes?: PaneNode;
  activePane?: string;
};

/** Commands the chat's Run card starts on this Mac, each in its repository's folder. */
export type RunRequest = { repo: string; command: string; label: string };

type ProjectFolders = {
  workspacePath: string | null;
  repositories: { name: string; localPath: string | null; isMain: boolean }[];
};

/** Where a terminal on this Mac opens: the main repository's folder, else the project's. */
function localFolder(p: ProjectFolders | undefined): string | null {
  if (!p) return null;
  const repo = p.repositories.find((r) => r.isMain && r.localPath) ?? p.repositories.find((r) => r.localPath);
  return repo?.localPath ?? p.workspacePath ?? null;
}

const STATUS_DOT: Record<string, string> = {
  running: "bg-emerald-400",
  provisioning: "bg-amber-400 animate-pulse",
  pending: "bg-amber-400 animate-pulse",
  error: "bg-destructive",
  destroying: "bg-muted-foreground",
  destroyed: "bg-muted-foreground",
};

/** Where a terminal into this sandbox opens, or null when it cannot yet. */
function terminalCwd(s: SandboxSummary): string | null {
  if (s.status !== "running") return null;
  if (s.provider === "local") return dockerTerminalTarget(s, "/opt/nexus");
  return s.publicIp ? `ssh://nexus@${s.publicIp}/opt/nexus` : null;
}

/** The panel's dragged width, per viewer (localStorage: a convenience, never required). */
function readWidth(): number {
  try {
    const raw = window.localStorage.getItem(BOTS_KEYS.projectPanelWidth);
    return raw ? Number(JSON.parse(raw)) : PROJECT_PANEL_DEFAULT_WIDTH;
  } catch {
    return PROJECT_PANEL_DEFAULT_WIDTH;
  }
}

function writeWidth(width: number) {
  try {
    window.localStorage.setItem(BOTS_KEYS.projectPanelWidth, JSON.stringify(width));
  } catch {
    // Blocked storage: the panel opens at its default width next time.
  }
}

export function useProjectSandboxes(projectId: string | null) {
  return useQuery({
    queryKey: ["sandboxes", projectId],
    queryFn: () => getSandboxes(projectId!),
    enabled: Boolean(projectId),
    // While one boots, follow it; once settled, a slow refresh is enough.
    refetchInterval: (q) =>
      (q.state.data ?? []).some((s) => s.status === "provisioning" || s.status === "pending") ? 4000 : 20_000,
  });
}

let seq = 0;
const newTab = (kind: Tab["kind"], tabs: Tab[], extra: Partial<Tab> = {}): Tab => ({
  id: `${kind}-${Date.now().toString(36)}-${seq++}`,
  kind,
  n: Math.max(0, ...tabs.filter((t) => t.kind === kind).map((t) => t.n)) + 1,
  ...(kind === "terminal" ? { session: newSessionId() } : {}),
  ...extra,
});
/** A new pane's id and the split's that holds it, unique like a tab's. */
const paneStamp = () => `${Date.now().toString(36)}-${seq++}`;
const tabLabel = (t: Tab) => {
  if (t.title) return t.title;
  if (t.file) return t.file.path.slice(t.file.path.lastIndexOf("/") + 1);
  const base = SURFACES.find((s) => s.kind === t.kind)?.label ?? t.kind;
  return t.kind === "terminal" && t.n > 1 ? `${base} ${t.n}` : base;
};

export function ProjectSandboxPanel({
  projectId,
  bot,
  open: requested,
  expanded,
  onExpand,
  onClose,
}: {
  projectId: string;
  /** The chat's face and id, for the Settings surface. */
  bot: { id?: string; shape: BotShape; color: string };
  /** A surface the chat header asked for (Sandbox ▾); bumps open one. `run`: terminals to start commands in. */
  open: { kind: SurfaceKind; at: number; run?: RunRequest[] } | null;
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  onClose: () => void;
}) {
  const sandboxes = useProjectSandboxes(projectId);
  // Dragged by its left edge; kept inside what the window allows, so the chat keeps its room.
  const [width, setWidth] = useState(() =>
    typeof window === "undefined"
      ? PROJECT_PANEL_DEFAULT_WIDTH
      : clampDockWidth(readWidth(), window.innerWidth),
  );
  useEffect(() => {
    const t = setTimeout(() => writeWidth(width), 300);
    return () => clearTimeout(t);
  }, [width]);
  useEffect(() => {
    const onResize = () => setWidth((w) => clampDockWidth(w, window.innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const live = (sandboxes.data ?? []).filter((s) => s.status !== "destroyed" && !s.archived);
  // A pick holds until a newer sandbox appears, which then takes the panel over.
  const newest = live[0]?.id ?? null;
  const [picked, setPicked] = useState<{ id: string; newest: string | null } | null>(null);
  const current = live.find((s) => picked && picked.newest === newest && s.id === picked.id) ?? live[0] ?? null;
  const cwd = current ? terminalCwd(current) : null;
  const booting = current?.status === "provisioning" || current?.status === "pending";
  const project = useQuery({
    queryKey: ["project", projectId],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}`);
      if (!res.ok) throw new Error("Could not load the project");
      return (await res.json()) as ProjectFolders;
    },
  });
  const here = localFolder(project.data);
  // Files: the sandbox's when one runs, unless switched to this Mac.
  const [filesLocal, setFilesLocal] = useState(false);

  // As you left them: the panel unmounts on another bot or view, and comes
  // back with its tabs, their terminals reattached to the shells that kept going.
  const [tabs, setTabs] = useState<Tab[]>(() => (readPanelMemory(projectId)?.tabs ?? []) as Tab[]);
  const [active, setActive] = useState<string | null>(() => readPanelMemory(projectId)?.active ?? null);
  useEffect(() => {
    writePanelMemory(projectId, { tabs, active });
  }, [projectId, tabs, active]);
  /** A terminal opens in the sandbox when it runs, otherwise (or when asked) on this Mac. */
  const terminalPlace = (onMac?: boolean): Partial<Tab> =>
    !onMac && cwd ? { cwd, local: false } : { cwd: here ?? "", local: true };
  const openSurface = (kind: SurfaceKind, onMac?: boolean) => {
    // One of each, except terminals: "+ Terminal" is another shell.
    const existing = kind === "terminal" ? null : tabs.find((t) => t.kind === kind);
    if (existing) return setActive(existing.id);
    const tab = newTab(kind, tabs, kind === "terminal" ? terminalPlace(onMac) : {});
    setTabs([...tabs, tab]);
    setActive(tab.id);
  };
  /** A file from the Files surface, as a tab of its own (one per file). */
  const openFileApart = (source: "local" | "sandbox", f: FileRef) => {
    const sandboxId = source === "sandbox" ? current?.id : undefined;
    const same = tabs.find(
      (t) => t.kind === "file" && t.file?.source === source && t.file.sandboxId === sandboxId && t.file.root === f.root && t.file.path === f.path,
    );
    if (same) return setActive(same.id);
    const tab = newTab("file", tabs, { file: { source, sandboxId, root: f.root, path: f.path } });
    setTabs([...tabs, tab]);
    setActive(tab.id);
  };
  const closeTab = (id: string) => {
    // Closing the tab is what ends its shell; leaving the panel does not.
    const closing = tabs.find((t) => t.id === id);
    if (closing?.kind === "terminal") {
      for (const pane of paneLeaves(tabPanes(closing))) if (pane.session) endTerminalSession(pane.session);
    } else if (closing?.session) endTerminalSession(closing.session);
    const rest = tabs.filter((t) => t.id !== id);
    setTabs(rest);
    if (active === id) setActive(rest.at(-1)?.id ?? null);
  };

  /** Another shell beside this pane (right) or under it (down), in the same place. */
  const splitTerminal = (tabId: string, pane: PaneLeaf, dir: "horizontal" | "vertical") => {
    const stamp = paneStamp();
    const added: PaneLeaf = { kind: "leaf", id: `pane-${stamp}`, session: newSessionId(), cwd: pane.cwd, local: pane.local };
    setTabs((ts) =>
      ts.map((t) => {
        if (t.id !== tabId) return t;
        const panes = splitPane(tabPanes(t), pane.id, dir, added, `split-${stamp}`);
        return panes ? { ...t, panes, activePane: added.id } : t;
      }),
    );
  };
  /** Closing a pane ends its shell; the last one closes the tab. */
  const closePane = (tabId: string, pane: PaneLeaf) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const panes = removePane(tabPanes(tab), pane.id);
    if (!panes) return closeTab(tabId);
    if (pane.session) endTerminalSession(pane.session);
    const activePane = tab.activePane && tab.activePane !== pane.id ? tab.activePane : paneLeaves(panes)[0]!.id;
    setTabs(tabs.map((t) => (t.id === tabId ? { ...t, panes, activePane } : t)));
  };
  const activatePane = (tabId: string, paneId: string) =>
    setTabs((ts) => ts.map((t) => (t.id === tabId && t.activePane !== paneId ? { ...t, activePane: paneId } : t)));
  /** Where a pane's shell opens, or null while it cannot (a sandbox that is not up yet). */
  const paneWhere = (pane: PaneLeaf): string | null =>
    // A terminal opened before the project loaded starts in its folder once known.
    pane.local ? pane.cwd || here || "" : (pane.cwd ?? null) || null;

  // Each shell is mounted once and moved into its pane's slot, so a split or a
  // closed neighbour never restarts it (the same as the project page's terminals).
  const [slots, setSlots] = useState<Record<string, HTMLElement>>({});
  const slotCallbacks = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const slotRef = useCallback((paneId: string) => {
    let cb = slotCallbacks.current.get(paneId);
    if (!cb) {
      cb = (el) =>
        setSlots((prev) => {
          if ((prev[paneId] ?? null) === el) return prev;
          const next = { ...prev };
          if (el) next[paneId] = el;
          else delete next[paneId];
          return next;
        });
      slotCallbacks.current.set(paneId, cb);
    }
    return cb;
  }, []);

  // Follow the sandbox (state adjusted while rendering, not in an effect):
  // its first appearance opens the setup log while it boots, or a terminal if
  // it already runs; when a booting one comes up, a terminal joins the log.
  const [seen, setSeen] = useState<{ id: string | null; status: string | null }>({ id: null, status: null });
  if (current && (seen.id !== current.id || seen.status !== current.status)) {
    const first = seen.id !== current.id;
    setSeen({ id: current.id, status: current.status });
    if (first && tabs.length === 0 && booting) {
      // Being set up: watch it happen. Otherwise the panel opens on its menu.
      const tab = newTab("log", []);
      setTabs([tab]);
      setActive(tab.id);
    } else if (!first && current.status === "running" && tabs.find((t) => t.id === active)?.kind === "log" && !tabs.some((t) => t.kind === "terminal")) {
      const tab = newTab("terminal", tabs, { cwd: cwd ?? undefined, local: false });
      setTabs([...tabs, tab]);
      setActive(tab.id);
    }
  }
  /**
   * One terminal per command, on this Mac, in its repository's folder (only
   * the project's own repositories — never a path from the chat).
   */
  const openRuns = (runs: RunRequest[]) => {
    let next = tabs;
    let focus: string | null = null;
    for (const r of runs) {
      // Already showing that output: go to it instead of opening another.
      const same = next.find((t) => t.kind === "terminal" && t.command === r.command);
      if (same) {
        focus ??= same.id;
        continue;
      }
      const repo = project.data?.repositories.find((x) => x.name === r.repo);
      const tab = newTab("terminal", next, { local: true, cwd: repo?.localPath ?? here ?? "", command: r.command, title: r.label });
      next = [...next, tab];
      focus ??= tab.id;
    }
    setTabs(next);
    if (focus) setActive(focus);
  };
  /** A process's live output (its log, tailed) in a terminal tab. */
  const openProcess = (p: LocalProcessView) => openRuns([{ repo: p.repo, command: tailCommand(p.logPath), label: p.label }]);
  const qc = useQueryClient();
  const { toast } = useToast();
  const runHere = (commands: RunRequest[]) => {
    void startLocalProcesses(projectId, commands)
      .then((started) => {
        void qc.invalidateQueries({ queryKey: ["local-processes", projectId] });
        if (started[0]) openProcess(started[0]);
      })
      .catch((err) => toast({ title: "Could not start it", description: (err as Error).message, variant: "destructive" }));
  };

  // The chat header's Sandbox ▾ asked for a surface.
  const [handled, setHandled] = useState(0);
  if (requested && requested.at !== handled && (!requested.run || project.data)) {
    setHandled(requested.at);
    if (requested.run?.length) openRuns(requested.run);
    else openSurface(requested.kind);
  }

  // T, F, L, P open surfaces while the panel has focus (not while typing in it).
  const rootRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, .xterm, .cm-editor, [contenteditable]")) return;
      const s = SURFACES.find((x) => x.key === e.key.toUpperCase());
      if (s) {
        e.preventDefault();
        openSurface(s.kind);
      }
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  });

  const activeTab = tabs.find((t) => t.id === active) ?? null;

  // ⌘W in the desktop app closes the tab you are in, not the window (the
  // native menu's "Close Tab" calls this). Nothing open: nothing happens.
  useEffect(() => {
    const w = window as unknown as { __nexuxCloseTab?: () => void };
    w.__nexuxCloseTab = () => {
      if (active) closeTab(active);
    };
    return () => {
      delete w.__nexuxCloseTab;
    };
  });

  return (
    <aside
      ref={rootRef}
      tabIndex={-1}
      style={expanded ? undefined : { width }}
      className={cn(
        "relative flex h-full shrink-0 flex-col overflow-hidden border-l border-border bg-background outline-none",
        // Never wider than the room it has, so it does not push the chat — or itself — past the window's edge.
        expanded ? "min-w-0 flex-1" : "max-w-[calc(100%-320px)] min-w-[320px]",
      )}
    >
      {!expanded && (
        <ResizeHandle
          side="left"
          label="Resize the panel"
          onResize={(x) => {
            const right = rootRef.current?.getBoundingClientRect().right ?? window.innerWidth;
            setWidth(clampDockWidth(right - x, window.innerWidth));
          }}
          onReset={() => setWidth(clampDockWidth(PROJECT_PANEL_DEFAULT_WIDTH, window.innerWidth))}
        />
      )}
      {/* Tabs, "+", and the panel's own controls. */}
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((t) => {
            const Icon = SURFACES.find((s) => s.kind === t.kind)?.icon ?? FileIcon;
            return (
              <div
                key={t.id}
                className={cn(
                  "group flex shrink-0 items-center gap-1.5 rounded-md py-1 pr-1 pl-2 text-[12.5px] transition-colors",
                  t.id === active ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <button type="button" className="flex items-center gap-1.5" onClick={() => setActive(t.id)} title={t.file?.path}>
                  {t.file ? (
                    <FileGlyph name={tabLabel(t)} />
                  ) : t.kind === "terminal" && t.local && cwd ? (
                    <Laptop className="h-3.5 w-3.5" />
                  ) : (
                    <Icon className="h-3.5 w-3.5" />
                  )}
                  {tabLabel(t)}
                </button>
                <button
                  type="button"
                  onClick={() => closeTab(t.id)}
                  aria-label={`Close ${tabLabel(t)}`}
                  className="rounded p-0.5 opacity-0 group-hover:opacity-100 hover:bg-background/60"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button size="icon-sm" variant="ghost" className="shrink-0 rounded-md" aria-label="Open a surface" />}
            >
              <Plus className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              {SURFACES.map((s) => (
                <DropdownMenuItem key={s.kind} onClick={() => openSurface(s.kind)}>
                  <s.icon />
                  <span className="flex-1">{s.kind === "terminal" && cwd ? "Terminal in the sandbox" : s.label}</span>
                  <kbd className="rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{s.key}</kbd>
                </DropdownMenuItem>
              ))}
              {cwd && (
                <DropdownMenuItem onClick={() => openSurface("terminal", true)}>
                  <Laptop />
                  <span className="flex-1">Terminal on this Mac</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          className="rounded-md"
          onClick={() => onExpand(!expanded)}
          aria-label={expanded ? "Back beside the chat" : "Expand"}
          title={expanded ? "Back beside the chat" : "Expand"}
        >
          {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </Button>
        <Button size="icon-sm" variant="ghost" className="rounded-md" onClick={onClose} aria-label="Close the panel">
          <X className="h-3.5 w-3.5" />
        </Button>
      </header>

      <div className="relative min-h-0 flex-1">
        {activeTab?.kind === "settings" ? (
          <ProjectDetailsPanel projectId={projectId} bot={bot} embedded />
        ) : activeTab?.kind === "prs" ? (
          <PullRequestsSurface projectId={projectId} />
        ) : activeTab?.kind === "processes" ? (
          <ProcessesSurface
            projectId={projectId}
            multiRepo={(project.data?.repositories.length ?? 0) > 1}
            onRun={runHere}
            onOpen={openProcess}
          />
        ) : activeTab?.kind === "tasks" ? (
          <div className="h-full overflow-y-auto px-4 py-4">
            <div className="mx-auto w-full max-w-xl">
              <ProjectTodos projectId={projectId} />
            </div>
          </div>
        ) : !activeTab ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <p className="text-[13px] font-medium">Open a surface</p>
            {!current && !sandboxes.isLoading && (
              <p className="-mt-1 max-w-64 text-center text-[11.5px] text-muted-foreground">
                Terminal, Files and Preview work on this Mac. The setup log needs a sandbox — ask the chat to run one.
              </p>
            )}
            <div className="w-64 space-y-0.5">
              {SURFACES.map((s) => (
                <button
                  key={s.kind}
                  type="button"
                  onClick={() => openSurface(s.kind)}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <s.icon className="h-4 w-4" />
                  <span className="flex-1">{s.label}</span>
                  <kbd className="rounded bg-muted px-1.5 text-[10px]">{s.key}</kbd>
                </button>
              ))}
            </div>
          </div>
        ) : !current && activeTab.kind === "log" ? (
          <Centered>
            {sandboxes.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "This needs a sandbox — ask the chat to run the project."}
          </Centered>
        ) : null}

        {/* Terminals stay mounted while hidden, so their shells live on. */}
        {tabs
          .filter((t) => t.kind === "terminal")
          .map((t) => {
            const panes = tabPanes(t);
            return (
              <div key={t.id} className={cn("absolute inset-0", t.id === active ? "block" : "hidden")}>
                <TerminalPanes
                  node={panes}
                  activePane={t.activePane ?? t.id}
                  split={panes.kind === "split"}
                  onActivate={(id) => activatePane(t.id, id)}
                  onSplit={(pane, dir) => splitTerminal(t.id, pane, dir)}
                  onNewTerminal={(pane) => openSurface("terminal", pane.local)}
                  onClose={(pane) => closePane(t.id, pane)}
                  slot={(pane) =>
                    paneWhere(pane) === null ? (
                      <Centered>The terminal opens when the sandbox is running.</Centered>
                    ) : (
                      <div ref={slotRef(pane.id)} className="h-full w-full" />
                    )
                  }
                />
              </div>
            );
          })}
        {tabs
          .filter((t) => t.kind === "terminal")
          .flatMap((t) => paneLeaves(tabPanes(t)))
          .map((pane) => {
            const where = paneWhere(pane);
            return where === null ? null : (
              <RealTerminal
                key={`${pane.id}:${where}`}
                workingDirectory={where || undefined}
                initialCommand={pane.command}
                sessionId={pane.session}
                slot={slots[pane.id] ?? null}
              />
            );
          })}
        {/* Files, preview and files opened apart stay mounted while hidden:
            their unsaved edits and the page they show live on. */}
        {tabs.some((t) => t.kind === "files") && (
          <div className={cn("absolute inset-0 flex flex-col", activeTab?.kind === "files" ? "flex" : "hidden")}>
            {current?.status === "running" && (
              <div className="flex shrink-0 gap-1 border-b border-border px-2 py-1.5">
                {[
                  { local: true, label: "This Mac" },
                  { local: false, label: "Sandbox" },
                ].map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    onClick={() => setFilesLocal(o.local)}
                    className={cn(
                      "rounded-md px-2 py-0.5 text-[11.5px]",
                      filesLocal === o.local ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            )}
            <div className="relative min-h-0 flex-1">
              <div className={cn("absolute inset-0", current?.status === "running" && !filesLocal ? "hidden" : "block")}>
                <FilesSurface
                  source={{ kind: "local", projectId }}
                  visible={activeTab?.kind === "files" && !(current?.status === "running" && !filesLocal)}
                  onOpenApart={(f) => openFileApart("local", f)}
                />
              </div>
              {current?.status === "running" && (
                <div className={cn("absolute inset-0", filesLocal ? "hidden" : "block")}>
                  <FilesSurface
                    key={current.id}
                    source={{ kind: "sandbox", projectId, sandboxId: current.id }}
                    visible={activeTab?.kind === "files" && !filesLocal}
                    onOpenApart={(f) => openFileApart("sandbox", f)}
                  />
                </div>
              )}
            </div>
          </div>
        )}
        {tabs
          .filter((t) => t.kind === "file" && t.file)
          .map((t) => {
            const f = t.file!;
            const ok = f.source === "local" || (current?.status === "running" && current.id === f.sandboxId);
            return (
              <div key={t.id} className={cn("absolute inset-0", t.id === active ? "block" : "hidden")}>
                {ok ? (
                  <FileApart
                    source={f.source === "local" ? { kind: "local", projectId } : { kind: "sandbox", projectId, sandboxId: f.sandboxId! }}
                    file={{ root: f.root, path: f.path }}
                    visible={t.id === active}
                  />
                ) : (
                  <Centered>This file is in a sandbox that is not running.</Centered>
                )}
              </div>
            );
          })}
        {current && activeTab?.kind === "log" && <SetupLogSurface projectId={projectId} sandbox={current} />}
        {tabs.some((t) => t.kind === "preview") && (
          <div className={cn("absolute inset-0", activeTab?.kind === "preview" ? "block" : "hidden")}>
            <PreviewSurface
              projectId={projectId}
              sandbox={current}
              remoteDocker={Boolean(current?.dockerHost)}
              visible={activeTab?.kind === "preview"}
              onOpenProcesses={() => openSurface("processes")}
            />
          </div>
        )}
      </div>

      {/* Where it runs, at a glance. */}
      {!current && here && (
        <footer className="flex h-7 shrink-0 items-center gap-1.5 border-t border-border px-3 text-[11px] text-muted-foreground">
          <Laptop className="h-3 w-3 shrink-0" />
          <span className="truncate font-mono" title={here}>
            This Mac · {here.replace(/^\/Users\/[^/]+/, "~")}
          </span>
        </footer>
      )}
      {current && (
        <footer className="flex h-7 shrink-0 items-center gap-1.5 border-t border-border px-3 text-[11px] text-muted-foreground">
          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", STATUS_DOT[current.status] ?? "bg-muted-foreground")} />
          {live.length > 1 ? (
            <SimpleSelect
              size="sm"
              className="w-auto max-w-full border-transparent bg-transparent font-mono text-xs dark:bg-transparent"
              value={current.id}
              onChange={(v) => setPicked({ id: v, newest })}
              options={live.map((s) => ({ value: s.id, label: `${s.name} · ${s.status}` }))}
            />
          ) : (
            <span className="truncate font-mono">
              {current.name} · {current.status}
            </span>
          )}
        </footer>
      )}
    </aside>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center px-8 text-center text-[12.5px] text-muted-foreground">
      {children}
    </div>
  );
}

/** Nexus's provisioning steps, then the bootstrap log from inside the machine; follows its end. */
function SetupLogSurface({ projectId, sandbox }: { projectId: string; sandbox: SandboxSummary }) {
  const booting = sandbox.status === "provisioning" || sandbox.status === "pending";
  const provisioning = useQuery({
    queryKey: ["sandbox-row-log", sandbox.id],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/sandboxes/${sandbox.id}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not read the sandbox");
      return (body.log as string) ?? "";
    },
    refetchInterval: booting ? 3000 : false,
  });
  const bootstrap = useQuery({
    queryKey: ["sandbox-bootstrap-log", sandbox.id],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/sandboxes/${sandbox.id}/bootstrap-log`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not read the setup log");
      return body as { log: string; complete: boolean; failed: boolean };
    },
    // Only once the machine exists; before that there is nothing inside to read.
    enabled: /bootstrap started|bootstrap complete/.test(provisioning.data ?? ""),
    refetchInterval: (q) => (q.state.data?.complete || q.state.data?.failed ? false : 4000),
    retry: false,
  });
  const failed = sandbox.status === "error" ? (sandbox.error ?? "Failed") : null;
  const text = [
    failed ? `Failed: ${failed}` : "",
    (provisioning.data ?? "").trim(),
    (bootstrap.data?.log ?? (bootstrap.isError ? `(${(bootstrap.error as Error).message})` : "")).trim(),
  ]
    .filter(Boolean)
    .join("\n\n");
  return (
    <pre
      ref={(el) => {
        // Stick to the bottom like a terminal, unless the user scrolled up.
        if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
      }}
      className="h-full overflow-auto px-3 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-muted-foreground"
    >
      {text || (booting ? "Starting… the setup log appears here as the machine comes up." : "No setup log.")}
      {booting && <span className="mt-1 block animate-pulse">▍</span>}
    </pre>
  );
}
