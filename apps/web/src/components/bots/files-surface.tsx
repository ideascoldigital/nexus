"use client";

// The Files surface of a project chat (spec 39), on this Mac or in the
// sandbox: a tree of the project's folders beside an editor with a tab per
// open file. Clicking a file opens it here; ⌘/Ctrl-click (or ↗) opens it apart,
// as a tab of its own in the panel. The search box finds files by name and
// lines by content. Saving checks the file is still the one that was opened —
// the chat may have changed it meanwhile — and asks before overwriting.

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Database,
  File as FileIcon,
  FileCode,
  FileCog,
  FileImage,
  FileJson,
  FileLock,
  FileTerminal,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Save,
  Search,
  SquareArrowOutUpRight,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { ResizeHandle } from "@/components/ui/resize-handle";
import { useT } from "@/i18n/provider";
import { cn } from "@/lib/utils";

// CodeMirror touches the DOM at import: client only.
const CodeEditor = dynamic(() => import("@/components/bots/code-editor").then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <Centered><Loader2 className="h-4 w-4 animate-spin" /></Centered>,
});

const SANDBOX_ROOT = "/opt/nexus";

export type FileSource =
  | { kind: "local"; projectId: string }
  | { kind: "sandbox"; projectId: string; sandboxId: string };

/** A file: which root (a repository on this Mac, the sandbox's /opt/nexus) and its path inside it. */
export type FileRef = { root: string; path: string };

type Root = { id: string; label: string; hint?: string };
type Entry = { name: string; dir: boolean; size: number; secret?: true };
type Read = { content: string | null; binary: boolean; truncated: boolean; version?: string };
type Hit = { path: string; line: number; text: string };
type SearchResult = { root: Root; names: string[]; matches: Hit[] };

const sourceKey = (s: FileSource) => (s.kind === "local" ? `local:${s.projectId}` : `sandbox:${s.sandboxId}`);
const refKey = (r: FileRef) => `${r.root}\u0000${r.path}`;
const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(typeof body.error === "string" ? body.error : "Something went wrong", res.status);
  return body as T;
}

function fileApi(s: FileSource) {
  const local = s.kind === "local";
  const base = local ? `/api/projects/${s.projectId}/files` : `/api/projects/${s.projectId}/sandboxes/${s.sandboxId}/files`;
  const e = encodeURIComponent;
  const abs = (root: string, rel: string) => (rel && rel !== "." ? `${root.replace(/\/$/, "")}/${rel}` : root);
  return {
    roots: async (): Promise<Root[]> =>
      local
        ? (await call<{ repos: { name: string; path: string }[] }>(base)).repos.map((r) => ({ id: r.name, label: r.name, hint: r.path }))
        : [{ id: SANDBOX_ROOT, label: "nexus", hint: SANDBOX_ROOT }],
    list: async (root: string, dir: string): Promise<Entry[]> =>
      (
        await call<{ entries: Entry[] }>(
          local ? `${base}?repo=${e(root)}&path=${e(dir || ".")}` : `${base}?path=${e(abs(root, dir))}`,
        )
      ).entries,
    read: async (f: FileRef): Promise<Read> => {
      const r = await call<{ content?: string | null; binary?: boolean; truncated?: boolean; version?: string }>(
        local ? `${base}?repo=${e(f.root)}&file=${e(f.path)}` : `${base}?file=${e(abs(f.root, f.path))}`,
      );
      return { content: r.content ?? null, binary: Boolean(r.binary), truncated: Boolean(r.truncated), version: r.version };
    },
    save: (f: FileRef, content: string, version?: string) =>
      call<{ version?: string }>(base, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          local ? { repo: f.root, file: f.path, content, version } : { file: abs(f.root, f.path), content, version },
        ),
      }),
    search: (root: string, q: string) =>
      call<{ names: string[]; matches: Hit[] }>(local ? `${base}?repo=${e(root)}&q=${e(q)}` : `${base}?path=${e(root)}&q=${e(q)}`),
  };
}
type FileApi = ReturnType<typeof fileApi>;

// ── Colour ──────────────────────────────────────────────────────────────────

type Look = { icon: typeof FileIcon; color: string };
const EXT_LOOK: Record<string, Look> = {};
const look = (icon: typeof FileIcon, color: string, exts: string[]) => exts.forEach((x) => (EXT_LOOK[x] = { icon, color }));
look(FileCode, "text-sky-500", ["ts", "tsx", "mts", "cts"]);
look(FileCode, "text-yellow-500", ["js", "jsx", "mjs", "cjs"]);
look(FileJson, "text-amber-500", ["json", "jsonc", "json5"]);
look(FileText, "text-blue-400", ["md", "mdx", "rst"]);
look(FileCode, "text-pink-500", ["css", "scss", "sass", "less", "styl"]);
look(FileCode, "text-orange-500", ["html", "htm", "vue", "svelte", "astro"]);
look(FileCode, "text-emerald-500", ["py", "pyi"]);
look(FileCode, "text-cyan-500", ["go"]);
look(FileCode, "text-orange-600", ["rs", "swift"]);
look(FileCode, "text-red-500", ["rb", "erb", "java", "scala"]);
look(FileCode, "text-violet-500", ["kt", "kts", "php", "cs", "fs", "ex", "exs", "elm", "dart"]);
look(FileCode, "text-blue-600", ["c", "h", "cpp", "hpp", "cc", "m", "mm", "lua", "zig"]);
look(FileTerminal, "text-green-500", ["sh", "bash", "zsh", "fish", "ps1", "bat"]);
look(FileCog, "text-violet-400", ["yml", "yaml", "toml", "ini", "conf", "cfg", "properties", "xml", "plist", "gradle"]);
look(Database, "text-teal-500", ["sql", "prisma", "graphql", "gql", "db", "sqlite"]);
look(FileImage, "text-fuchsia-500", ["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "avif", "bmp"]);
look(FileLock, "text-muted-foreground", ["lock", "lockb"]);
look(FileText, "text-muted-foreground", ["txt", "log", "csv", "tsv"]);

function fileLook(name: string): Look {
  const lower = name.toLowerCase();
  if (lower === "package.json") return { icon: FileJson, color: "text-green-600" };
  if (lower === "dockerfile" || lower.startsWith("docker-compose") || lower.startsWith("dockerfile.")) return { icon: FileCog, color: "text-sky-600" };
  if (lower.startsWith(".git") || lower === ".dockerignore" || lower === ".npmignore") return { icon: FileCog, color: "text-orange-400" };
  if (lower.startsWith(".env")) return { icon: FileCog, color: "text-yellow-600" };
  if (lower.startsWith("readme")) return { icon: FileText, color: "text-sky-500" };
  if (lower === "makefile" || lower === "justfile") return { icon: FileTerminal, color: "text-green-500" };
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  return EXT_LOOK[ext] ?? { icon: FileIcon, color: "text-muted-foreground" };
}

export function FileGlyph({ name, className }: { name: string; className?: string }) {
  const { icon: Icon, color } = fileLook(name);
  return <Icon className={cn("h-3.5 w-3.5 shrink-0", color, className)} />;
}

const dimmed = (name: string) => name.startsWith(".") || name === "node_modules";

// ── Memory ──────────────────────────────────────────────────────────────────

/**
 * Unsaved edits, by source and file: they outlive the surface (another bot,
 * a file opened apart) for the app's session, as terminals' shells do.
 */
const drafts = new Map<string, Doc>();
type Doc = { value: string; base: string; version?: string };

type FilesMemory = { open: FileRef[]; active: string | null; expanded: string[]; width: number; explorer: boolean };
const MEMORY_KEY = "nexux:files-surface";

function readMemory(key: string): FilesMemory | null {
  try {
    const all = JSON.parse(sessionStorage.getItem(MEMORY_KEY) ?? "{}") as Record<string, FilesMemory>;
    const m = all[key];
    if (!m || !Array.isArray(m.open)) return null;
    return {
      open: m.open.filter((f) => f && typeof f.root === "string" && typeof f.path === "string"),
      active: typeof m.active === "string" ? m.active : null,
      expanded: Array.isArray(m.expanded) ? m.expanded.filter((x) => typeof x === "string") : [],
      width: typeof m.width === "number" ? m.width : EXPLORER_DEFAULT,
      explorer: m.explorer !== false,
    };
  } catch {
    return null;
  }
}

function writeMemory(key: string, m: FilesMemory) {
  try {
    const all = JSON.parse(sessionStorage.getItem(MEMORY_KEY) ?? "{}") as Record<string, FilesMemory>;
    all[key] = m;
    sessionStorage.setItem(MEMORY_KEY, JSON.stringify(all));
  } catch {
    // Blocked or full: the surface just starts fresh next time.
  }
}

const EXPLORER_DEFAULT = 230;
const EXPLORER_MIN = 160;
/** Below this the tree and the editor take turns instead of sharing the width. */
const NARROW = 520;

// ── The surface ─────────────────────────────────────────────────────────────

export function FilesSurface({
  source,
  visible = true,
  onOpenApart,
  reveal = null,
}: {
  source: FileSource;
  /** Hidden surfaces stay mounted (their edits live on); this says when it shows. */
  visible?: boolean;
  /** A file to open in the editor and show in the tree (⌘P); `at` tells one ask from the next. */
  reveal?: { file: FileRef; at: number } | null;
  /** Open a file as a panel tab of its own. */
  onOpenApart?: (file: FileRef) => void;
}) {
  const t = useT("botPanel");
  const tc = useT("common");
  const srcKey = sourceKey(source);
  const api = useMemo(() => fileApi(source), [srcKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const qc = useQueryClient();
  const roots = useQuery({ queryKey: ["files-roots", srcKey], queryFn: api.roots });

  const [mem] = useState(() => readMemory(srcKey));
  const [open, setOpen] = useState<FileRef[]>(mem?.open ?? []);
  const [active, setActive] = useState<string | null>(mem?.active ?? null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(mem?.expanded ?? []));
  const [width, setWidth] = useState(mem?.width ?? EXPLORER_DEFAULT);
  const [explorer, setExplorer] = useState(mem?.explorer ?? true);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [goto, setGoto] = useState<Record<string, { line: number; at: number }>>({});
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    writeMemory(srcKey, { open, active, expanded: [...expanded], width, explorer });
  }, [srcKey, open, active, expanded, width, explorer]);

  // How wide the surface is decides whether the tree sits beside the editor.
  const rootRef = useRef<HTMLDivElement>(null);
  const [surfaceWidth, setSurfaceWidth] = useState(800);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && e.contentRect.width > 0 && setSurfaceWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const narrow = surfaceWidth < NARROW;
  const explorerWidth = Math.min(Math.max(width, EXPLORER_MIN), Math.max(EXPLORER_MIN, surfaceWidth - 240));

  const openFile = (f: FileRef, line?: number) => {
    const key = refKey(f);
    setOpen((o) => (o.some((x) => refKey(x) === key) ? o : [...o, f]));
    setActive(key);
    if (line) setGoto((g) => ({ ...g, [key]: { line, at: Date.now() } }));
    if (narrow) setExplorer(false);
  };
  // Asked from outside (⌘P): open it here, its folders unfolded down to it.
  const [revealed, setRevealed] = useState(0);
  if (reveal && reveal.at !== revealed) {
    setRevealed(reveal.at);
    const f = reveal.file;
    const parts = f.path.split("/").slice(0, -1);
    const dirs = [`${f.root}\u0000`, ...parts.map((_, i) => `${f.root}\u0000${parts.slice(0, i + 1).join("/")}`)];
    setExpanded((s) => new Set([...s, ...dirs]));
    setQuery("");
    openFile(f);
  }
  const dropTab = (key: string) => {
    const rest = open.filter((x) => refKey(x) !== key);
    setOpen(rest);
    setDirty((d) => {
      const next = { ...d };
      delete next[key];
      return next;
    });
    if (active === key) setActive(rest.at(-1) ? refKey(rest.at(-1)!) : null);
    if (!rest.length && narrow) setExplorer(true);
  };
  const closeFile = (f: FileRef) => {
    const key = refKey(f);
    if (dirty[key] && !window.confirm(t("filesDiscardConfirm", { name: baseName(f.path) }))) return;
    drafts.delete(`${srcKey}|${key}`);
    dropTab(key);
  };
  const openApart = (f: FileRef) => {
    if (!onOpenApart) return openFile(f);
    // Its edits go with it (the draft); it leaves these tabs so one editor holds them.
    dropTab(refKey(f));
    onOpenApart(f);
  };
  const toggle = (key: string) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  if (roots.isLoading) return <Centered><Loader2 className="h-4 w-4 animate-spin" /></Centered>;
  if (roots.isError) return <Centered>{(roots.error as Error).message}</Centered>;
  if (!roots.data?.length) return <Centered>{t("filesNoRepos")}</Centered>;

  const showExplorer = explorer;
  const showEditor = !narrow || !explorer;

  return (
    <div ref={rootRef} className="flex h-full min-h-0">
      {showExplorer && (
        <div
          style={narrow ? undefined : { width: explorerWidth }}
          className={cn("relative flex min-h-0 shrink-0 flex-col border-border", narrow ? "w-full" : "border-r")}
        >
          <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setQuery("")}
                placeholder={t("filesSearchPlaceholder")}
                className="h-7 w-full rounded-md border border-input bg-transparent pr-6 pl-7 text-[12px] outline-none focus:border-ring"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label={t("filesClearSearch")}
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <Button
              size="icon-sm"
              variant="ghost"
              className="rounded-md"
              title={tc("refresh")}
              aria-label={tc("refresh")}
              onClick={() => {
                void qc.invalidateQueries({ queryKey: ["files-dir", srcKey] });
                void qc.invalidateQueries({ queryKey: ["files-search", srcKey] });
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
            {(!narrow || open.length > 0) && (
              <Button size="icon-sm" variant="ghost" className="rounded-md" title={t("filesHide")} aria-label={t("filesHide")} onClick={() => setExplorer(false)}>
                <PanelLeftClose className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto py-1">
            {debounced ? (
              <SearchResults api={api} srcKey={srcKey} roots={roots.data} query={debounced} onOpen={openFile} onOpenApart={openApart} />
            ) : roots.data.length === 1 ? (
              <TreeDir
                api={api}
                srcKey={srcKey}
                root={roots.data[0]!.id}
                dir="."
                depth={0}
                expanded={expanded}
                toggle={toggle}
                active={active}
                onOpen={openFile}
                onOpenApart={openApart}
              />
            ) : (
              roots.data.map((r) => {
                const key = `${r.id}\u0000`;
                const isOpen = expanded.has(key);
                return (
                  <div key={r.id}>
                    <button
                      type="button"
                      onClick={() => toggle(key)}
                      title={r.hint}
                      className="flex w-full items-center gap-1 px-2 py-1 text-left text-[11px] font-semibold tracking-wide text-muted-foreground uppercase hover:text-foreground"
                    >
                      {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                      <span className="truncate">{r.label}</span>
                    </button>
                    {isOpen && (
                      <TreeDir
                        api={api}
                        srcKey={srcKey}
                        root={r.id}
                        dir="."
                        depth={0}
                        expanded={expanded}
                        toggle={toggle}
                        active={active}
                        onOpen={openFile}
                        onOpenApart={openApart}
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>
          {!narrow && (
            <ResizeHandle
              side="right"
              label={t("filesResize")}
              className="-right-1.5"
              onResize={(x) => {
                const left = rootRef.current?.getBoundingClientRect().left ?? 0;
                setWidth(Math.round(x - left));
              }}
              onReset={() => setWidth(EXPLORER_DEFAULT)}
            />
          )}
        </div>
      )}

      {showEditor && (
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-9 shrink-0 items-stretch border-b border-border">
            {!explorer && (
              <button
                type="button"
                onClick={() => setExplorer(true)}
                title={t("filesShow")}
                aria-label={t("filesShow")}
                className="flex shrink-0 items-center px-2 text-muted-foreground hover:text-foreground"
              >
                <PanelLeftOpen className="h-3.5 w-3.5" />
              </button>
            )}
            <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
              {open.map((f) => {
                const key = refKey(f);
                const on = key === active;
                return (
                  <div
                    key={key}
                    title={f.path}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        closeFile(f);
                      }
                    }}
                    className={cn(
                      "group flex shrink-0 items-center gap-1.5 border-r border-border pr-1 pl-2.5 text-[12px]",
                      on ? "bg-background text-foreground shadow-[inset_0_-2px_0_var(--primary)]" : "bg-muted/40 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <button type="button" className="flex items-center gap-1.5" onClick={() => setActive(key)}>
                      <FileGlyph name={baseName(f.path)} />
                      <span className="max-w-40 truncate">{baseName(f.path)}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => closeFile(f)}
                      aria-label={t("panelCloseTab", { label: baseName(f.path) })}
                      className="flex h-4 w-4 items-center justify-center rounded hover:bg-accent"
                    >
                      {dirty[key] ? (
                        <>
                          <span className="h-2 w-2 rounded-full bg-foreground/70 group-hover:hidden" />
                          <X className="hidden h-3 w-3 group-hover:block" />
                        </>
                      ) : (
                        <X className={cn("h-3 w-3", on ? "opacity-100" : "opacity-0 group-hover:opacity-100")} />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="relative min-h-0 flex-1">
            {open.map((f) => {
              const key = refKey(f);
              return (
                <FileDocument
                  key={key}
                  api={api}
                  srcKey={srcKey}
                  file={f}
                  active={visible && key === active}
                  goto={goto[key] ?? null}
                  onDirty={(d) => setDirty((all) => (all[key] === d ? all : { ...all, [key]: d }))}
                  onOpenApart={onOpenApart ? () => openApart(f) : undefined}
                />
              );
            })}
            {!open.length && (
              <Centered>
                {t("filesPickHint")}
                <br />
                {t("filesPickApartHint")}
              </Centered>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** A single file, opened apart: its own panel tab. */
export function FileApart({ source, file, visible }: { source: FileSource; file: FileRef; visible: boolean }) {
  const srcKey = sourceKey(source);
  const api = useMemo(() => fileApi(source), [srcKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="relative h-full">
      <FileDocument api={api} srcKey={srcKey} file={file} active={visible} goto={null} onDirty={() => {}} />
    </div>
  );
}

// ── The tree ────────────────────────────────────────────────────────────────

type TreeProps = {
  api: FileApi;
  srcKey: string;
  root: string;
  dir: string;
  depth: number;
  expanded: Set<string>;
  toggle: (key: string) => void;
  active: string | null;
  onOpen: (f: FileRef) => void;
  onOpenApart: (f: FileRef) => void;
};

function TreeDir(p: TreeProps) {
  const t = useT("botPanel");
  const listing = useQuery({
    queryKey: ["files-dir", p.srcKey, p.root, p.dir],
    queryFn: () => p.api.list(p.root, p.dir),
  });
  const pad = (depth: number) => ({ paddingLeft: 8 + depth * 12 });
  if (listing.isLoading) {
    return (
      <div style={pad(p.depth)} className="py-1 text-[11.5px] text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" />
      </div>
    );
  }
  if (listing.isError) {
    return (
      <div style={pad(p.depth)} className="py-1 pr-2 text-[11.5px] text-destructive">
        {(listing.error as Error).message}
      </div>
    );
  }
  return (
    <>
      {(listing.data ?? []).map((e) => {
        const rel = p.dir === "." ? e.name : `${p.dir}/${e.name}`;
        const key = `${p.root}\u0000${rel}`;
        if (e.dir) {
          const isOpen = p.expanded.has(key);
          return (
            <div key={e.name}>
              <button
                type="button"
                disabled={e.secret}
                onClick={() => p.toggle(key)}
                style={pad(p.depth)}
                className={cn(
                  "flex w-full items-center gap-1 py-[3px] pr-2 text-left text-[12.5px] enabled:hover:bg-accent/70",
                  dimmed(e.name) && "text-muted-foreground",
                )}
              >
                {isOpen ? <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />}
                {isOpen ? (
                  <FolderOpen className={cn("h-3.5 w-3.5 shrink-0", dimmed(e.name) ? "text-muted-foreground" : "text-amber-500")} />
                ) : (
                  <Folder className={cn("h-3.5 w-3.5 shrink-0", dimmed(e.name) ? "text-muted-foreground" : "text-amber-500")} />
                )}
                <span className="truncate">{e.name}</span>
              </button>
              {isOpen && <TreeDir {...p} dir={rel} depth={p.depth + 1} />}
            </div>
          );
        }
        const f = { root: p.root, path: rel };
        return (
          <div key={e.name} className="group relative">
            <button
              type="button"
              disabled={e.secret}
              title={e.secret ? t("filesSecret") : rel}
              onClick={(ev) => (ev.metaKey || ev.ctrlKey ? p.onOpenApart(f) : p.onOpen(f))}
              style={{ paddingLeft: 8 + p.depth * 12 + 16 }}
              className={cn(
                "flex w-full items-center gap-1.5 py-[3px] pr-7 text-left text-[12.5px] enabled:hover:bg-accent/70",
                p.active === key && "bg-accent text-foreground",
                (e.secret || dimmed(e.name)) && "text-muted-foreground",
              )}
            >
              {e.secret ? <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <FileGlyph name={e.name} />}
              <span className="truncate">{e.name}</span>
            </button>
            {!e.secret && (
              <button
                type="button"
                onClick={() => p.onOpenApart(f)}
                title={t("filesOpenApart")}
                aria-label={t("filesOpenApartOf", { name: e.name })}
                className="absolute top-1/2 right-1.5 hidden -translate-y-1/2 rounded p-0.5 text-muted-foreground group-hover:block hover:bg-background hover:text-foreground"
              >
                <SquareArrowOutUpRight className="h-3 w-3" />
              </button>
            )}
          </div>
        );
      })}
      {listing.data?.length === 0 && (
        <div style={pad(p.depth + 1)} className="py-1 text-[11.5px] text-muted-foreground italic">
          {t("filesEmptyDir")}
        </div>
      )}
    </>
  );
}

// ── Search ──────────────────────────────────────────────────────────────────

function Highlight({ text, query }: { text: string; query: string }) {
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const parts: React.ReactNode[] = [];
  let i = 0;
  for (let at = lower.indexOf(q); at >= 0 && q; at = lower.indexOf(q, i)) {
    parts.push(text.slice(i, at), <mark key={at} className="rounded-sm bg-amber-300/60 text-foreground dark:bg-amber-500/40">{text.slice(at, at + q.length)}</mark>);
    i = at + q.length;
  }
  parts.push(text.slice(i));
  return <>{parts}</>;
}

function SearchResults({
  api,
  srcKey,
  roots,
  query,
  onOpen,
  onOpenApart,
}: {
  api: FileApi;
  srcKey: string;
  roots: Root[];
  query: string;
  onOpen: (f: FileRef, line?: number) => void;
  onOpenApart: (f: FileRef) => void;
}) {
  const t = useT("botPanel");
  const results = useQuery({
    queryKey: ["files-search", srcKey, query],
    queryFn: () => Promise.all(roots.map(async (root): Promise<SearchResult> => ({ root, ...(await api.search(root.id, query)) }))),
  });
  if (results.isLoading) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 text-[12px] text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("filesSearching")}
      </div>
    );
  }
  if (results.isError) return <p className="px-3 py-2 text-[12px] text-destructive">{(results.error as Error).message}</p>;
  const all = results.data ?? [];
  const many = roots.length > 1;
  const names = all.flatMap((r) => r.names.map((path) => ({ root: r.root, path })));
  const grouped = all.flatMap((r) => {
    const byFile = new Map<string, Hit[]>();
    for (const h of r.matches) byFile.set(h.path, [...(byFile.get(h.path) ?? []), h]);
    return [...byFile.entries()].map(([path, hits]) => ({ root: r.root, path, hits }));
  });
  if (!names.length && !grouped.length) return <p className="px-3 py-2 text-[12px] text-muted-foreground">{t("filesNoMatch", { query })}</p>;
  const where = (root: Root, path: string) => {
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    return [many ? root.label : "", dir].filter(Boolean).join(" · ");
  };
  const hitCount = grouped.reduce((n, g) => n + g.hits.length, 0);
  return (
    <div className="space-y-2 pb-2">
      {names.length > 0 && (
        <section>
          <h4 className="px-3 py-1 text-[10.5px] font-semibold tracking-wide text-muted-foreground uppercase">{t("filesNameHits", { count: names.length })}</h4>
          {names.map(({ root, path }) => (
            <button
              key={`${root.id}\u0000${path}`}
              type="button"
              title={path}
              onClick={(e) => (e.metaKey || e.ctrlKey ? onOpenApart({ root: root.id, path }) : onOpen({ root: root.id, path }))}
              className="flex w-full items-center gap-1.5 px-3 py-[3px] text-left text-[12.5px] hover:bg-accent/70"
            >
              <FileGlyph name={baseName(path)} />
              <span className="shrink-0 truncate">
                <Highlight text={baseName(path)} query={query} />
              </span>
              <span className="truncate text-[11px] text-muted-foreground">{where(root, path)}</span>
            </button>
          ))}
        </section>
      )}
      {grouped.length > 0 && (
        <section>
          <h4 className="px-3 py-1 text-[10.5px] font-semibold tracking-wide text-muted-foreground uppercase">
            {t("filesContentHits", { count: grouped.length, hits: hitCount })}
          </h4>
          {grouped.map(({ root, path, hits }) => (
            <div key={`${root.id}\u0000${path}`} className="mb-1">
              <button
                type="button"
                title={path}
                onClick={() => onOpen({ root: root.id, path }, hits[0]?.line)}
                className="flex w-full items-center gap-1.5 px-3 py-[3px] text-left text-[12.5px] hover:bg-accent/70"
              >
                <FileGlyph name={baseName(path)} />
                <span className="shrink-0 truncate font-medium">{baseName(path)}</span>
                <span className="truncate text-[11px] text-muted-foreground">{where(root, path)}</span>
              </button>
              {hits.map((h) => (
                <button
                  key={h.line}
                  type="button"
                  onClick={() => onOpen({ root: root.id, path }, h.line)}
                  className="flex w-full items-baseline gap-2 py-[2px] pr-2 pl-8 text-left font-mono text-[11.5px] text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                >
                  <span className="w-7 shrink-0 text-right text-[10.5px] opacity-70">{h.line}</span>
                  <span className="truncate">
                    <Highlight text={h.text.trim()} query={query} />
                  </span>
                </button>
              ))}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// ── One open file ───────────────────────────────────────────────────────────

function FileDocument({
  api,
  srcKey,
  file,
  active,
  goto,
  onDirty,
  onOpenApart,
}: {
  api: FileApi;
  srcKey: string;
  file: FileRef;
  active: boolean;
  goto: { line: number; at: number } | null;
  onDirty: (dirty: boolean) => void;
  onOpenApart?: () => void;
}) {
  const t = useT("botPanel");
  const tc = useT("common");
  const qc = useQueryClient();
  const draftKey = `${srcKey}|${refKey(file)}`;
  const readKey = ["files-read", srcKey, file.root, file.path];
  const [doc, setDoc] = useState<Doc | null>(() => drafts.get(draftKey) ?? null);
  const isDirty = doc !== null && doc.value !== doc.base;
  const read = useQuery({
    queryKey: readKey,
    queryFn: () => api.read(file),
    // While it is in front and untouched, it follows the file on disk (the chat edits it too).
    refetchInterval: active && !isDirty ? 6000 : false,
    refetchOnWindowFocus: active,
  });
  const [conflict, setConflict] = useState(false);

  // Take what was read: at first, and again whenever the file changes on disk
  // while nothing here is unsaved. With unsaved edits, it asks instead.
  const data = read.data;
  const [seen, setSeen] = useState<string | null>(null);
  if (data && data.content !== null && (data.version ?? "") !== seen) {
    setSeen(data.version ?? "");
    if (!doc || doc.value === doc.base) setDoc({ value: data.content, base: data.content, version: data.version });
  }
  const changedOnDisk = Boolean(isDirty && data?.version && doc?.version && data.version !== doc.version);

  useEffect(() => {
    if (doc && doc.value !== doc.base) drafts.set(draftKey, doc);
    else drafts.delete(draftKey);
  }, [doc, draftKey]);
  useEffect(() => onDirty(isDirty), [isDirty]); // eslint-disable-line react-hooks/exhaustive-deps

  // What is saved is what was there when Save was pressed: typing on while it
  // saves leaves those later keystrokes unsaved, as they are.
  const save = useMutation({
    mutationFn: (v: { content: string; version?: string }) => api.save(file, v.content, v.version),
    onSuccess: (res, { content: saved }) => {
      setConflict(false);
      setDoc((d) => (d ? { value: d.value, base: saved, version: res.version } : d));
      setSeen(res.version ?? "");
      qc.setQueryData<Read>(readKey, { content: saved, binary: false, truncated: false, version: res.version });
    },
    onError: (err) => {
      if (err instanceof HttpError && err.status === 409) setConflict(true);
    },
  });
  const trySave = () => {
    if (doc && isDirty && !save.isPending && !readOnly) save.mutate({ content: doc.value, version: doc.version });
  };
  const reload = () => {
    setConflict(false);
    if (data?.content != null) setDoc({ value: data.content, base: data.content, version: data.version });
    void read.refetch().then((r) => r.data?.content != null && setDoc({ value: r.data.content, base: r.data.content, version: r.data.version }));
  };

  const readOnly = Boolean(data?.truncated);
  const name = baseName(file.path);
  return (
    <div className={cn("absolute inset-0 flex flex-col", !active && "hidden")}>
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3 text-[11.5px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate font-mono" title={file.path}>
          {file.path.split("/").join(" › ")}
        </span>
        {save.isPending ? (
          <span className="flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" /> {tc("saving")}
          </span>
        ) : save.isError && !conflict ? (
          <span className="truncate text-destructive" title={(save.error as Error).message}>
            {(save.error as Error).message}
          </span>
        ) : readOnly ? (
          <span>{t("filesReadOnly")}</span>
        ) : isDirty ? (
          <span>{t("filesUnsaved")}</span>
        ) : null}
        {onOpenApart && (
          <Button size="icon-sm" variant="ghost" className="h-6 w-6 rounded-md" title={t("filesOpenApart")} aria-label={t("filesOpenApart")} onClick={onOpenApart}>
            <SquareArrowOutUpRight className="h-3 w-3" />
          </Button>
        )}
        <Button
          size="sm"
          variant={isDirty ? "default" : "ghost"}
          className="h-6 gap-1 rounded-md px-2 text-[11.5px]"
          disabled={!isDirty || save.isPending || readOnly}
          onClick={trySave}
          title={t("filesSaveShortcut")}
        >
          <Save className="h-3 w-3" /> {tc("save")}
        </Button>
      </div>
      {(conflict || changedOnDisk) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[12px]">
          <span className="min-w-0 flex-1">{t("filesChangedOnDisk", { name })}</span>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11.5px]" onClick={reload}>
            {t("filesReloadTheirs")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11.5px]"
            onClick={() => {
              setConflict(false);
              if (doc) save.mutate({ content: doc.value });
            }}
          >
            {t("filesOverwriteMine")}
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        {read.isError && !doc ? (
          <Centered>{(read.error as Error).message}</Centered>
        ) : data?.binary ? (
          <Centered>{t("filesBinary")}</Centered>
        ) : !doc ? (
          <Centered>
            <Loader2 className="h-4 w-4 animate-spin" />
          </Centered>
        ) : (
          <CodeEditor
            value={doc.value}
            filename={name}
            readOnly={readOnly}
            onChange={(value) => setDoc((d) => (d ? { ...d, value } : d))}
            onSave={trySave}
            goto={goto}
          />
        )}
      </div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full items-center justify-center px-8 text-center text-[12.5px] text-muted-foreground">{children}</div>;
}
