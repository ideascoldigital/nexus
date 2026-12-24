"use client";

// The project card's Run section (spec 39): what each repository can run on
// this Mac — its dev/start scripts first, the rest behind "more" — with a Run
// button, or, once it runs, its URL, its output and Stop. Same Run path as
// the chat's card: detached, one process per repository.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ExternalLink, Loader2, Play, Square, SquareTerminal } from "lucide-react";

import { useLocalProcesses, type LocalProcessView } from "@/components/bots/local-processes-strip";
import { useT } from "@/i18n/provider";
import type { Runnable } from "@/lib/runnables";
import { cn } from "@/lib/utils";
import { openExternal } from "@/services/updates";

/** The process a runnable is (running), if any: same repository, same script. */
function runningAs(r: Runnable, procs: LocalProcessView[]): LocalProcessView | null {
  const ends = new RegExp(`(^|\\s)(run\\s+)?${r.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  return procs.find((p) => p.running && p.repo === r.repo && ends.test(p.command.trim())) ?? null;
}

export function ProjectRunnables({
  projectId,
  multiRepo,
  onRun,
  onOpenProcess,
  scroll = true,
}: {
  projectId: string;
  /** Cap the list's height and scroll it (the floating card); a page lets it grow. */
  scroll?: boolean;
  /** Name the repository on each row. */
  multiRepo: boolean;
  onRun: (commands: { repo: string; command: string; label: string }[]) => void;
  onOpenProcess: (proc: LocalProcessView) => void;
}) {
  const t = useT("botPanel");
  const tc = useT("common");
  const qc = useQueryClient();
  const [more, setMore] = useState(false);
  const runnables = useQuery({
    queryKey: ["project-runnables", projectId],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/runnables`);
      return res.ok ? ((await res.json()) as Runnable[]) : [];
    },
    staleTime: 30_000,
  });
  const procs = useLocalProcesses(projectId).data ?? [];
  const stop = useMutation({
    mutationFn: async (id: string) => {
      await fetch(`/api/projects/${projectId}/local-processes/${id}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["local-processes", projectId] }),
  });

  const all = runnables.data ?? [];
  if (!all.length) return null;
  const primary = all.filter((r) => r.primary);
  const rest = all.filter((r) => !r.primary);
  // Nothing app-like: show the first few anyway.
  const shown = primary.length ? (more ? all : primary) : more ? all : all.slice(0, 3);
  const hidden = all.length - shown.length;
  const icon = "flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

  return (
    <>
      <div className="mx-2.5 my-1 h-px bg-border" />
      <p className="px-2.5 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">{t("runOnThisMac")}</p>
      <div className={cn(scroll && "max-h-64 overflow-y-auto overscroll-contain")}>
      {shown.map((r) => {
        const proc = runningAs(r, procs);
        return (
          <div key={`${r.repo}:${r.name}`} className="flex items-center gap-2.5 rounded-lg px-2.5 py-1 text-[13px] hover:bg-accent/40" title={r.command}>
            {proc ? (
              <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                <span className="absolute h-2 w-2 animate-ping rounded-full bg-emerald-400 opacity-50" />
                <span className="relative h-2 w-2 rounded-full bg-emerald-400" />
              </span>
            ) : (
              <Play className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 flex-1 truncate">
              <span className="font-mono text-[12.5px]">{r.name}</span>
              {multiRepo && <span className="text-muted-foreground"> · {r.repo}</span>}
            </span>
            {proc ? (
              <span className="flex shrink-0 items-center">
                {proc.url && (
                  <button
                    type="button"
                    onClick={() => void openExternal(proc.url!)}
                    className="flex items-center gap-1 px-1 font-mono text-[11px] text-violet-300 hover:text-violet-200"
                  >
                    {proc.url.replace(/^https?:\/\//, "")}
                    <ExternalLink className="h-3 w-3" />
                  </button>
                )}
                <button type="button" onClick={() => onOpenProcess(proc)} className={icon} aria-label={t("procShowOutputOf", { label: r.name })} title={t("procShowOutput")}>
                  <SquareTerminal className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => stop.mutate(proc.id)}
                  disabled={stop.isPending && stop.variables === proc.id}
                  className={cn(icon, "hover:text-destructive")}
                  aria-label={t("procStop", { label: r.name })}
                  title={tc("stop")}
                >
                  {stop.isPending && stop.variables === proc.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3 fill-current" />}
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onRun([{ repo: r.repo, command: r.command, label: multiRepo ? `${r.repo} · ${r.name}` : r.name }])}
                className="flex h-6 shrink-0 items-center gap-1 rounded-full border border-border px-2 text-[11.5px] transition-colors hover:bg-accent"
              >
                <Play className="h-2.5 w-2.5 fill-current" />
                {t("runButton")}
              </button>
            )}
          </div>
        );
      })}
      </div>
      {(hidden > 0 || (more && rest.length > 0)) && (
        <button
          type="button"
          onClick={() => setMore(!more)}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1 text-left text-[12.5px] text-muted-foreground transition-colors hover:bg-accent/60"
        >
          <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", more && "rotate-180")} />
          {more ? t("runFewer") : t("runMoreScripts", { count: hidden })}
        </button>
      )}
    </>
  );
}
