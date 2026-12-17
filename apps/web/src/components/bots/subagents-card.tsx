"use client";

import { useState } from "react";
import { Bot, Check, ChevronDown, ChevronRight, Circle, Loader2, Square, X } from "lucide-react";

import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { cn } from "@/lib/utils";
import type { BotStep, BotSubagent } from "@/services/bots";

const statusLabel = (t: Translator<"bots">, status: BotSubagent["status"]) =>
  ({
    running: t("subagentWorking"),
    done: t("subagentDone"),
    failed: t("subagentFailed"),
    stopped: t("subagentStopped"),
  })[status];

function StatusIcon({ status }: { status: BotSubagent["status"] }) {
  if (status === "running") return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-500" />;
  if (status === "done") return <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />;
  if (status === "failed") return <X className="h-3.5 w-3.5 shrink-0 text-destructive" />;
  return <Square className="h-3 w-3 shrink-0 fill-current text-muted-foreground" />;
}

const stepText = (s: BotStep) => `${s.app} ${s.action}${s.detail ? ` · ${s.detail}` : ""}`;

/** One subagent: what it was asked to do, how it is going, and — open — every step it took. */
function SubagentRow({ agent }: { agent: BotSubagent }) {
  const t = useT("bots");
  const [open, setOpen] = useState(false);
  const last = agent.steps.at(-1);
  const line =
    agent.status === "running"
      ? last
        ? stepText(last)
        : t("subagentStarting")
      : (agent.summary ?? (agent.steps.length ? t("subagentSteps", { count: agent.steps.length }) : statusLabel(t, agent.status)));
  return (
    <li className="rounded-lg border border-border/60 bg-background/60">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2.5 px-3 py-2 text-left"
      >
        <span className="relative shrink-0">
          <Bot className="h-4 w-4 text-muted-foreground" />
          {agent.status === "running" && <span className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-sky-500" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-medium text-foreground/90">{agent.description}</span>
          <span className="block truncate text-[11.5px] text-muted-foreground">{line}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          <StatusIcon status={agent.status} />
          <span className="hidden sm:inline">{statusLabel(t, agent.status)}</span>
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>
      {open && (
        <div className="border-t border-border/60 px-3 py-2">
          <p className="mb-1.5 text-[11px] text-muted-foreground">
            {t.rich("subagentType", { type: agent.type }, { mono: (c) => <span className="font-mono">{c}</span> })}
          </p>
          {agent.steps.length ? (
            <ol className="space-y-1">
              {agent.steps.map((s, i) => (
                <li key={i} className="flex min-w-0 items-center gap-2 text-[12px]">
                  <Circle className="h-1.5 w-1.5 shrink-0 fill-current text-muted-foreground/60" />
                  <span className="min-w-0 truncate">
                    <span className="font-medium text-foreground/85">{s.app}</span>{" "}
                    <span className="text-muted-foreground">
                      {s.action}
                      {s.detail ? ` · ${s.detail}` : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[12px] text-muted-foreground">{t("subagentNoSteps")}</p>
          )}
          {agent.summary && agent.status !== "running" && <p className="mt-2 text-[12px] text-foreground/80">{agent.summary}</p>}
        </div>
      )}
    </li>
  );
}

/**
 * The subagents a reply started, as one card: how many and how many are still
 * working, and a row per subagent that opens onto its own steps. Open while
 * any is working, folded once they are all done.
 */
export function SubagentsCard({ subagents }: { subagents: BotSubagent[] }) {
  const t = useT("bots");
  const working = subagents.filter((a) => a.status === "running").length;
  const [folded, setFolded] = useState<boolean | null>(null);
  const isFolded = folded ?? working === 0;
  if (!subagents.length) return null;
  return (
    <div className="w-full max-w-[34rem] rounded-xl border border-border/70 bg-muted/30 p-2">
      <button
        type="button"
        onClick={() => setFolded(!isFolded)}
        aria-expanded={!isFolded}
        className="flex w-full items-center gap-2.5 px-1.5 py-1 text-left"
      >
        <span className="flex -space-x-1.5">
          {subagents.slice(0, 3).map((a) => (
            <span
              key={a.id}
              className={cn(
                "flex h-5 w-5 items-center justify-center rounded-full border border-background bg-muted",
                a.status === "running" && "ring-1 ring-sky-500/60",
              )}
            >
              <Bot className="h-3 w-3 text-muted-foreground" />
            </span>
          ))}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] font-medium">
            {t("subagentCount", { count: subagents.length })}
          </span>
          <span className={cn("block text-[11px]", working ? "text-sky-600 dark:text-sky-400" : "text-muted-foreground")}>
            {working ? t("subagentsWorking", { count: working }) : t("subagentsAllFinished")}
          </span>
        </span>
        {isFolded ? <ChevronRight className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
      </button>
      {!isFolded && (
        <ul className="mt-1.5 space-y-1.5">
          {subagents.map((a) => (
            <SubagentRow key={a.id} agent={a} />
          ))}
        </ul>
      )}
    </div>
  );
}
