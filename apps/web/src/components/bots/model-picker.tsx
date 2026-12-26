"use client";

// The composer's model picker: which Claude a bot runs on and how hard it
// thinks (claude --model / --effort), saved on the bot and used from its next
// message. Models on the left (search, ⌘1–4), reasoning on the right.

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";
import { siClaude } from "simple-icons";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { CLAUDE_MODELS, EFFORTS, modelShortLabel, searchModels } from "@/lib/claude-models";
import { cn } from "@/lib/utils";
import { updateBot } from "@/services/bots";
import { getCredentials } from "@/services/sandbox";

/** Two letters that tell a saved Claude account apart: "Work Max" → WM, "jairo" → JA. */
const accountInitials = (name: string): string => {
  const words = name.trim().split(/[\s@._-]+/).filter(Boolean);
  const text = words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0] ?? "?").slice(0, 2);
  return text.toUpperCase();
};

function ClaudeMark({ className, account }: { className?: string; account?: string | null }) {
  const mark = (
    <svg viewBox="0 0 24 24" className={cn("shrink-0", className)} fill={`#${siClaude.hex}`} aria-hidden>
      <path d={siClaude.path} />
    </svg>
  );
  if (!account) return mark;
  // The account's badge sits on the mark's corner (which Claude account is in use).
  return (
    <span className="relative inline-flex shrink-0">
      {mark}
      <span className="absolute -bottom-1 -right-2 rounded-full bg-muted px-1 text-[8px] font-bold leading-[12px] text-foreground ring-1 ring-border">
        {accountInitials(account)}
      </span>
    </span>
  );
}

const effortText = (t: Translator<"bots">, effort: string | null | undefined): string | null => {
  switch (effort) {
    case "low":
      return t("effortLow");
    case "medium":
      return t("effortMedium");
    case "high":
      return t("effortHigh");
    case "xhigh":
      return t("effortExtraHigh");
    case "max":
      return t("effortMax");
    default:
      return null;
  }
};

export function ModelPicker({
  bot,
}: {
  bot: { id: string; model: string | null; effort: string | null; claudeCredentialId?: string | null };
}) {
  const t = useT("bots");
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // Shown at once; the server catches up.
  const [local, setLocal] = useState<{ model: string | null; effort: string | null } | null>(null);
  // Saved Claude accounts; the badge shows only when there is a choice to tell apart.
  const credentials = useQuery({ queryKey: ["cloud-credentials"], queryFn: getCredentials });
  const accounts = (credentials.data ?? []).filter((c) => c.provider === "claude");
  const [localAccount, setLocalAccount] = useState<string | null | undefined>(undefined);
  const chosenAccount = localAccount !== undefined ? localAccount : (bot.claudeCredentialId ?? null);
  // No saved choice (or a deleted one) runs on the oldest account, like resolveClaudeCodeToken.
  const account = accounts.find((a) => a.id === chosenAccount) ?? accounts[0] ?? null;
  const badge = accounts.length > 1 ? (account?.name ?? null) : null;
  const model = local ? local.model : bot.model;
  const effort = local ? local.effort : bot.effort;

  const save = useMutation({
    mutationFn: (next: { model?: string | null; effort?: string | null; claudeCredentialId?: string | null }) => updateBot(bot.id, next),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bots"] });
      qc.invalidateQueries({ queryKey: ["bot-feed", bot.id] });
    },
    onError: (err) => {
      setLocal(null);
      setLocalAccount(undefined);
      toast({ title: t("modelChangeFailed"), description: (err as Error).message, variant: "destructive" });
    },
  });
  const pick = (next: { model?: string | null; effort?: string | null }) => {
    setLocal({ model: next.model !== undefined ? next.model : model, effort: next.effort !== undefined ? next.effort : effort });
    save.mutate(next);
  };

  const pickAccount = (id: string) => {
    setLocalAccount(id);
    save.mutate({ claudeCredentialId: id });
  };

  // ⌘1–4 pick a model while the picker is open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const n = Number(e.key);
      if (n >= 1 && n <= CLAUDE_MODELS.length) {
        e.preventDefault();
        e.stopPropagation();
        pick({ model: CLAUDE_MODELS[n - 1]!.id });
      }
    };
    // Captured first, so ⌘1–4 pick a model here instead of jumping to the bot with that number.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const { models, custom } = searchModels(query);
  const effortName = effortText(t, effort);
  const modelName = model ? modelShortLabel(model) : t("modelDefault");
  const row =
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-accent/70";

  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), o || setQuery(""))}>
      <PopoverTrigger
        render={
          <button
            type="button"
            title={badge ? `${t("modelPickerTitle")} · ${badge}` : t("modelPickerTitle")}
            className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition-colors hover:bg-accent"
          />
        }
      >
        <ClaudeMark className="h-3.5 w-3.5" account={badge} />
        <span className={cn("font-medium text-foreground", badge && "ml-1.5")}>{modelName}</span>
        {effortName && <span className="text-muted-foreground">{effortName}</span>}
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} className="w-[min(560px,calc(100vw-2rem))] gap-0 rounded-xl p-0">
        <div className="flex min-h-[260px]">
          {/* Claude accounts: which saved credential this chat runs on */}
          {accounts.length > 1 && (
            <div className="flex w-[148px] shrink-0 flex-col gap-0.5 border-r border-border p-2">
              <p className="mb-1.5 border-b border-border px-2 pb-2 text-[12.5px] text-muted-foreground">{t("modelAccount")}</p>
              {accounts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => pickAccount(a.id)}
                  title={a.name}
                  className={cn(row, "px-2", account?.id === a.id && "bg-accent")}
                >
                  <ClaudeMark className="h-4 w-4" account={a.name} />
                  <span className="ml-1.5 flex-1 truncate">{a.name}</span>
                  {account?.id === a.id && <Check className="h-3.5 w-3.5 text-muted-foreground" />}
                </button>
              ))}
            </div>
          )}
          {/* Models */}
          <div className="flex min-w-0 flex-1 flex-col border-r border-border p-2">
            <label className="mb-1.5 flex items-center gap-2 border-b border-border px-2 pb-2">
              <Search className="h-3.5 w-3.5 text-muted-foreground" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const first = models[0]?.id ?? custom;
                    if (first) pick({ model: first });
                  }
                }}
                placeholder={t("modelSearch")}
                className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
              />
            </label>
            {models.map((m) => {
              const i = CLAUDE_MODELS.findIndex((x) => x.id === m.id);
              return (
                <button key={m.id} type="button" onClick={() => pick({ model: m.id })} className={row}>
                  <ClaudeMark className="h-4 w-4" />
                  <span className="flex-1 truncate">{m.label}</span>
                  {model === m.id && <Check className="h-3.5 w-3.5 text-muted-foreground" />}
                  <kbd className="rounded bg-muted px-1.5 text-[10px] text-muted-foreground">⌘{i + 1}</kbd>
                </button>
              );
            })}
            {custom && (
              <button type="button" onClick={() => pick({ model: custom })} className={row}>
                <ClaudeMark className="h-4 w-4" />
                <span className="flex-1 truncate">
                  {t.rich("modelUseCustom", { model: custom }, { mono: (c) => <span className="font-mono">{c}</span> })}
                </span>
              </button>
            )}
            {!query && (
              <button type="button" onClick={() => pick({ model: null })} className={cn(row, "text-muted-foreground")}>
                <span className="h-4 w-4" />
                <span className="flex-1">{t("modelClaudeDefault")}</span>
                {!model && <Check className="h-3.5 w-3.5" />}
              </button>
            )}
            {!models.length && !custom && <p className="px-2.5 py-2 text-[12px] text-muted-foreground">{t("modelNoMatch")}</p>}
          </div>

          {/* Reasoning */}
          <div className="flex w-[190px] shrink-0 flex-col p-2">
            <div className="mb-1.5 flex items-baseline justify-between border-b border-border px-2 pb-2 text-[12.5px] text-muted-foreground">
              <span>{t("modelReasoning")}</span>
              <span className="text-[11px]">{modelName}</span>
            </div>
            {EFFORTS.map((e) => (
              <button key={e.id} type="button" onClick={() => pick({ effort: e.id })} className={row}>
                <span className="flex-1">{effortText(t, e.id)}</span>
                {effort === e.id && <Check className="h-3.5 w-3.5 text-muted-foreground" />}
              </button>
            ))}
            <button type="button" onClick={() => pick({ effort: null })} className={cn(row, "text-muted-foreground")}>
              <span className="flex-1">{t("modelDefault")}</span>
              {!effort && <Check className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
        <p className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">{t("modelAppliesNext")}</p>
      </PopoverContent>
    </Popover>
  );
}
