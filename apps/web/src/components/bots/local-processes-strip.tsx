"use client";

// Over a project chat's composer: the project's apps running on this Mac
// (spec 39). They run detached, so they are still here after a reload or a
// restart of Nexus — this is where you see that, open one's output in a
// terminal, follow its URL, stop it, or start it again once it ended.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, RotateCcw, Square, SquareTerminal, X } from "lucide-react";

import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import { cn } from "@/lib/utils";
import { openExternal } from "@/services/updates";

export type LocalProcessView = {
  id: string;
  repo: string;
  label: string;
  command: string;
  logPath: string;
  startedAt: string;
  stoppedAt?: string;
  running: boolean;
  url: string | null;
};

const json = { "content-type": "application/json" };

export function useLocalProcesses(projectId: string | null) {
  return useQuery({
    queryKey: ["local-processes", projectId],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/local-processes`);
      return res.ok ? ((await res.json()) as LocalProcessView[]) : [];
    },
    enabled: Boolean(projectId),
    refetchInterval: (q) => ((q.state.data ?? []).some((p) => p.running) ? 3000 : 10_000),
  });
}

/** Start commands on this Mac; resolves with the processes started. */
export async function startLocalProcesses(
  projectId: string,
  commands: { repo: string; command: string; label: string }[],
): Promise<LocalProcessView[]> {
  const started: LocalProcessView[] = [];
  for (const c of commands) {
    const res = await fetch(`/api/projects/${projectId}/local-processes`, { method: "POST", headers: json, body: JSON.stringify(c) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${c.label}: ${typeof body.error === "string" ? body.error : "could not start"}`);
    started.push({ ...(body as LocalProcessView), running: true, url: null });
  }
  return started;
}

/** A terminal command that shows a process's output live (Ctrl-C leaves the view, not the app). */
export const tailCommand = (logPath: string) => `tail -n 400 -F '${logPath.replace(/'/g, `'\\''`)}'`;

/** Stop (or, once ended, remove) and start-again for a project's processes. */
export function useProcessActions(projectId: string, onOpen: (proc: LocalProcessView) => void) {
  const t = useT("botPanel");
  const qc = useQueryClient();
  const { toast } = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: ["local-processes", projectId] });
  const stop = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/projects/${projectId}/local-processes/${id}`, { method: "DELETE", headers: json, body: "{}" });
      if (!res.ok) throw new Error(t("procStopFailed"));
    },
    // Dismissed ones leave at once, not on the next poll.
    onMutate: (id) => {
      qc.setQueryData<LocalProcessView[]>(["local-processes", projectId], (old) =>
        old?.filter((p) => p.running || p.id !== id),
      );
    },
    onSettled: refresh,
    onError: (err) => toast({ title: (err as Error).message, variant: "destructive" }),
  });
  const restart = useMutation({
    mutationFn: (p: LocalProcessView) => startLocalProcesses(projectId, [{ repo: p.repo, command: p.command, label: p.label }]),
    onSuccess: (started) => {
      refresh();
      if (started[0]) onOpen(started[0]);
    },
    onError: (err) => toast({ title: t("procRestartFailed"), description: (err as Error).message, variant: "destructive" }),
  });

  return { stop, restart };
}

export function LocalProcessesStrip({
  projectId,
  onOpen,
}: {
  projectId: string;
  /** Show its output in a panel terminal. */
  onOpen: (proc: LocalProcessView) => void;
}) {
  const t = useT("botPanel");
  const tc = useT("common");
  const list = useLocalProcesses(projectId);
  const { stop, restart } = useProcessActions(projectId, onOpen);

  const procs = list.data ?? [];
  if (!procs.length) return null;
  const icon = "flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {procs.map((p) => {
        const crashed = !p.running && !p.stoppedAt;
        return (
          <div
            key={p.id}
            className="flex max-w-full animate-in items-center gap-2 rounded-xl border border-border bg-card/70 py-1 pr-1 pl-2.5 duration-300 fade-in"
            title={`${p.command}\n${p.running ? t("procRunning") : crashed ? t("procEndedOnItsOwn") : t("procStoppedTitle")}`}
          >
            <span className="relative flex h-2 w-2 shrink-0">
              {p.running && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-50" />}
              <span className={cn("relative inline-flex h-2 w-2 rounded-full", p.running ? "bg-emerald-400" : crashed ? "bg-destructive" : "bg-muted-foreground/50")} />
            </span>
            <span className={cn("text-[12.5px] font-medium", !p.running && "text-muted-foreground")}>{p.label}</span>
            {p.running && p.url ? (
              <button
                type="button"
                onClick={() => void openExternal(p.url!)}
                className="flex items-center gap-1 font-mono text-[11px] text-violet-300 hover:text-violet-200"
              >
                {p.url.replace(/^https?:\/\//, "")}
                <ExternalLink className="h-3 w-3" />
              </button>
            ) : (
              !p.running && <span className="text-[11px] text-muted-foreground">{crashed ? t("procEnded") : t("procStopped")}</span>
            )}
            <span className="flex items-center">
              <button type="button" onClick={() => onOpen(p)} className={icon} aria-label={t("procShowOutputOf", { label: p.label })} title={t("procShowOutputInTerminal")}>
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
                  <button
                    type="button"
                    onClick={() => restart.mutate(p)}
                    disabled={restart.isPending}
                    className={icon}
                    aria-label={t("procStartAgainOf", { label: p.label })}
                    title={t("procStartAgain")}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stop.mutate(p.id)}
                    className={icon}
                    aria-label={t("procRemoveOf", { label: p.label })}
                    title={t("procRemove")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
