"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Folder,
  FolderGit2,
  ChevronUp,
  Loader2,
  CornerDownLeft,
  Check,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/provider";
import { completion, joinTyped, matchDirs, splitTyped } from "@/lib/path-suggest";

interface DirEntry {
  name: string;
  path: string;
  isGitRepo: boolean;
}

interface BrowseResult {
  current: string;
  parent: string;
  dirs: DirEntry[];
}

interface FolderPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (path: string) => void;
  initialPath?: string;
}

export function FolderPicker({
  open,
  onOpenChange,
  onSelect,
  initialPath,
}: FolderPickerProps) {
  const t = useT("projects");
  const tc = useT("common");
  const [currentPath, setCurrentPath] = useState(initialPath || "~");
  const [pathInput, setPathInput] = useState(initialPath || "~");
  const [data, setData] = useState<BrowseResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // What is being typed after the last slash: it narrows the list to the
  // folders it could become. Empty once a folder is opened.
  const [fragment, setFragment] = useState("");
  const [active, setActive] = useState(0);
  // Set once the arrow keys are used: the highlighted folder is then the one
  // Enter opens and "Select" picks, even with nothing typed.
  const [picked, setPicked] = useState(false);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  // Only the latest answer counts: a slow listing of a folder typed past
  // must not replace the one that is on screen now.
  const asked = useRef(0);

  const browse = useCallback(async (dir: string, typing?: { fragment: string }, fallback = false) => {
    const mine = ++asked.current;
    if (!typing) setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/browse-directory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ directory: dir }),
      });
      const result = await res.json();
      if (mine !== asked.current) return;
      if (!res.ok) {
        // Half a path is not a mistake to report: there is just nothing to offer yet.
        if (typing) setData(null);
        else if (fallback && dir !== "~") {
          // The suggested start (e.g. ~/Projects) need not exist on this machine.
          void browse("~");
          return;
        } else setError(result.error || t("folderBrowseFailed"));
        return;
      }
      setData(result);
      setCurrentPath(result.current);
      if (!typing) {
        setPathInput(result.current);
        setFragment("");
      }
      setActive(0);
      setPicked(false);
    } catch {
      if (mine !== asked.current) return;
      if (typing) setData(null);
      else setError(t("folderBrowseDirectoryFailed"));
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (open) {
      browse(initialPath || "~", undefined, true);
    }
  }, [open, initialPath, browse]);

  const matches = useMemo(() => {
    const found = matchDirs(data?.dirs ?? [], fragment);
    // A name typed whole goes first, so it is the one picked.
    const want = fragment.toLowerCase();
    const exact = want ? found.filter((d) => d.name.toLowerCase() === want) : [];
    return exact.length ? [...exact, ...found.filter((d) => !exact.includes(d))] : found;
  }, [data, fragment]);
  const exactMatch = fragment
    ? matches.find((d) => d.name.toLowerCase() === fragment.toLowerCase())
    : undefined;
  // Something typed that points at a folder that exists, whole.
  const found = !!data && !loading && (fragment ? !!exactMatch : pathInput.trim().endsWith("/"));
  // With something typed, the folder it points at is the one that would be
  // selected; with nothing, the folder being listed.
  const chosen =
    fragment || picked ? matches[Math.min(active, matches.length - 1)] : undefined;
  const selected = chosen?.path ?? currentPath;

  // The folder typed so far, as typed, and when it was last listed.
  const listed = useRef<string | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (typingTimer.current && clearTimeout(typingTimer.current)), []);

  function handleType(value: string) {
    setPathInput(value);
    const typed = splitTyped(value, currentPath);
    setFragment(typed.fragment);
    setActive(0);
    setPicked(false);
    if (typingTimer.current) clearTimeout(typingTimer.current);
    if (typed.dir === listed.current || typed.dir === data?.current) return;
    typingTimer.current = setTimeout(() => {
      listed.current = typed.dir;
      void browse(typed.dir, { fragment: typed.fragment });
    }, 120);
  }

  function handleNavigate(dir: string) {
    listed.current = null;
    browse(dir);
  }

  function handlePathSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (chosen) handleNavigate(chosen.path);
    else if (pathInput.trim()) handleNavigate(pathInput.trim());
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (matches.length === 0) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setPicked(true);
      setActive((i) => (Math.min(i, matches.length - 1) + step + matches.length) % matches.length);
      return;
    }
    if (e.key !== "Tab" || e.shiftKey || !fragment) return;
    const typed = splitTyped(pathInput, currentPath);
    // Tab on a name already whole steps into it, as a shell does.
    const whole = matches.length === 1 || completion(matches, fragment) === null ? chosen?.name : null;
    const name = whole ?? completion(matches, fragment);
    if (!name) return;
    e.preventDefault();
    const dir = pathInput.includes("/") ? typed.dir : currentPath;
    handleType(whole ? `${joinTyped(dir, name)}/` : joinTyped(dir, name));
  }

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active, picked, matches]);

  function handleSelect() {
    onSelect(selected);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md overflow-hidden">
        <DialogHeader>
          <DialogTitle>{t("folderTitle")}</DialogTitle>
        </DialogHeader>

        {/* Path input with navigation */}
        <form onSubmit={handlePathSubmit} className="flex gap-2 min-w-0">
          <Input
            value={pathInput}
            onChange={(e) => handleType(e.target.value)}
            onKeyDown={handleKeyDown}
            autoComplete="off"
            spellCheck={false}
            className="h-8 text-xs font-mono flex-1 min-w-0"
            placeholder="/path/to/folder"
          />
          <Button type="submit" variant="outline" size="icon-sm">
            <CornerDownLeft className="h-3.5 w-3.5" />
          </Button>
        </form>

        {error && <p className="text-xs text-destructive">{error}</p>}
        {found && !error && (
          <p className="flex items-center gap-1.5 text-xs text-emerald-400 min-w-0">
            <Check className="h-3 w-3 shrink-0" />
            <span className="truncate">{t("folderFound")}</span>
          </p>
        )}

        {/* Directory listing */}
        <ScrollArea className="h-[300px] -mx-1 px-1 min-w-0 [&_[data-slot=scroll-area-viewport]>div]:!block [&_[data-slot=scroll-area-viewport]>div]:!min-w-0">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          ) : data ? (
            <div className="space-y-0.5 min-w-0">
              {/* Go up */}
              {data.current !== data.parent && (
                <button
                  type="button"
                  onClick={() => handleNavigate(data.parent)}
                  className="w-full flex items-center gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-muted/50 transition-colors"
                >
                  <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">..</span>
                </button>
              )}

              {matches.length === 0 && (
                <p className="text-xs text-muted-foreground/60 text-center py-8">
                  {fragment ? t("folderNoMatches", { name: fragment }) : t("folderNoSubdirectories")}
                </p>
              )}

              {matches.map((dir) => (
                <button
                  key={dir.path}
                  ref={selected === dir.path ? activeRef : undefined}
                  type="button"
                  onDoubleClick={() => handleNavigate(dir.path)}
                  onClick={() => {
                    setCurrentPath(dir.path);
                    setPathInput(dir.path);
                    setFragment("");
                    setPicked(false);
                  }}
                  className={cn(
                    "w-full min-w-0 flex items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors",
                    selected === dir.path
                      ? "bg-primary/10 ring-1 ring-primary/20"
                      : "hover:bg-muted/50"
                  )}
                >
                  {dir.isGitRepo ? (
                    <FolderGit2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  )}
                  <span className="text-xs truncate min-w-0">{dir.name}</span>
                  {dir.isGitRepo && (
                    <span className="ml-auto text-[9px] text-emerald-400/60 shrink-0">
                      git
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            !error && (
              <p className="text-xs text-muted-foreground/60 text-center py-8">
                {t("folderNoSuchFolder")}
              </p>
            )
          )}
        </ScrollArea>

        <div className="flex items-center gap-2 pt-1 border-t border-border/50 min-w-0">
          {/* A long path is cut at its start: the end is the folder that matters. */}
          <code
            title={selected}
            dir="rtl"
            className="text-[10px] text-muted-foreground font-mono truncate flex-1 min-w-0 text-left"
          >
            <bdi>{selected}</bdi>
          </code>
          <span className="text-[10px] text-muted-foreground/60 shrink-0">{t("folderTypeHint")}</span>
        </div>

        <DialogFooter>
          <DialogClose render={<Button variant="ghost" size="sm" />}>
            {tc("cancel")}
          </DialogClose>
          <Button size="sm" onClick={handleSelect}>
            {t("folderSelectThis")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
