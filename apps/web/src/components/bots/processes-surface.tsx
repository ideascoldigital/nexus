"use client";

// The panel's Processes surface (spec 39): every app of the project started
// on this Mac — from the chat's Run card or the project card — running or
// just ended, with its command, how long it has been up, its URL, its output,
// Stop / start again / remove; and under it, what else the repositories can run.

import { useEffect, useState } from "react";
import { ExternalLink, Loader2, RotateCcw, Square, SquareTerminal, X } from "lucide-react";

import { ProjectRunnables } from "@/components/bots/project-runnables";
import { useLocalProcesses, useProcessActions, type LocalProcessView } from "@/components/bots/local-processes-strip";
import { useT } from "@/i18n/provider";
import { elapsedLabel } from "@/lib/sandbox-phase";
import { cn } from "@/lib/utils";
import { openExternal } from "@/services/updates";

export function ProcessesSurface({
  projectId,
  multiRepo,
  onRun,
  onOpen,
}: {
  projectId: string;
  multiRepo: boolean;
  onRun: (commands: { repo: string; command: string; label: string }[]) => void;
  /** Show a process's output in a terminal tab. */
  onOpen: (proc: LocalProcessView) => void;
}) {
  const t = useT("botPanel");
  const tc = useT("common");
  const list = useLocalProcesses(projectId);
  const { stop, restart } = useProcessActions(projectId, onOpen);
  const procs = list.data ?? [];
  // Uptime ticks.
  const [now, setNow] = useState(() => Date.now());
  const anyRunning = procs.some((p) => p.running);
  useEffect(() => {
    if (!anyRunning) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [anyRunning]);
  const icon = "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

  return (
    <div className="h-full overflow-y-auto px-4 py-4">
      <div className="mx-auto w-full max-w-xl">
        <p className="pb-2 text-[13px] font-semibold">{t("processesTitle")}</p>
        {!procs.length && !list.isLoading && (
          <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-[12.5px] text-muted-foreground">
            {t("processesEmpty")}
          </p>
        )}
        <ul className="space-y-1.5">
          {procs.map((p) => {
            const crashed = !p.running && !p.stoppedAt;
            return (
              <li key={p.id} className="flex items-center gap-3 rounded-xl border border-border bg-card/60 py-2 pr-1.5 pl-3">
                <span className="relative flex h-2 w-2 shrink-0">
                  {p.running && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-50" />}
                  <span className={cn("relative inline-flex h-2 w-2 rounded-full", p.running ? "bg-emerald-400" : crashed ? "bg-destructive" : "bg-muted-foreground/50")} />
                </span>
                <button type="button" onClick={() => onOpen(p)} className="min-w-0 flex-1 text-left" title={t("procShowOutput")}>
                  <p className="flex items-baseline gap-1.5 truncate text-[13px] font-medium">
                    <span className={cn("truncate", !p.running && "text-muted-foreground")}>{p.label}</span>
                    {p.label !== p.repo && !p.repo.startsWith("device:") && <span className="shrink-0 text-[11.5px] font-normal text-muted-foreground">{p.repo}</span>}
                    <span className="ml-auto shrink-0 font-mono text-[11px] font-normal text-muted-foreground tabular-nums">
                      {p.running ? elapsedLabel(p.startedAt, now) : crashed ? t("procEnded") : t("procStopped")}
                    </span>
                  </p>
                  <code className="block truncate font-mono text-[11px] text-muted-foreground">{p.command}</code>
                </button>
                {p.running && p.url && (
                  <button
                    type="button"
                    onClick={() => void openExternal(p.url!)}
                    className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-violet-300 hover:text-violet-200"
                  >
                    {p.url.replace(/^https?:\/\//, "")}
                    <ExternalLink className="h-3 w-3" />
                  </button>
                )}
                <span className="flex shrink-0 items-center">
                  <button type="button" onClick={() => onOpen(p)} className={icon} aria-label={t("procShowOutputOf", { label: p.label })} title={t("procShowOutput")}>
                    <SquareTerminal className="h-3.5 w-3.5" />
                  </button>
                  {p.running ? (
                    <button
                      type="button"
                      onClick={() => stop.mutate(p.id)}
                      disabled={stop.isPending && stop.variables === p.id}
                      className={cn(icon, "hover:text-destructive")}
                      aria-label={t("procStop", { label: p.label })}
                      title={tc("stop")}
                    >
                      {stop.isPending && stop.variables === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3 fill-current" />}
                    </button>
                  ) : (
                    <>
                      <button type="button" onClick={() => restart.mutate(p)} disabled={restart.isPending} className={icon} aria-label={t("procStartAgainOf", { label: p.label })} title={t("procStartAgain")}>
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => stop.mutate(p.id)} className={icon} aria-label={t("procRemoveOf", { label: p.label })} title={t("procRemove")}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 -mx-2.5">
          <ProjectRunnables projectId={projectId} multiRepo={multiRepo} onRun={onRun} onOpenProcess={onOpen} scroll={false} />
        </div>
      </div>
    </div>
  );
}
