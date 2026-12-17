"use client";

// The chat's "/" menu and the /skills dialog (spec 38). Loaded skills go into
// the bot's computer before its next message; Claude Code picks them up by
// itself, and "/<skill>" asks for one by name.

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Eraser, Loader2, Minimize2, Search, Sparkles, Wand2 } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { SlashOption } from "@/lib/bot-skills";
import { cn } from "@/lib/utils";
import { getBotSkills, installBotSkill, setBotSkills, type BotSkill } from "@/services/bots";

export const botSkillsKey = (botId: string) => ["bot-skills", botId] as const;

export function useBotSkills(botId: string) {
  return useQuery({
    queryKey: botSkillsKey(botId),
    queryFn: () => getBotSkills(botId).then((r) => r.skills),
    staleTime: 30_000,
  });
}

/** The menu above the composer while a "/command" is being typed. */
export function SlashMenu({
  options,
  active,
  onHover,
  onPick,
}: {
  options: SlashOption[];
  active: number;
  onHover: (i: number) => void;
  onPick: (o: SlashOption) => void;
}) {
  const t = useT("bots");
  if (options.length === 0) return null;
  const describe = (o: SlashOption) =>
    o.kind === "skills"
      ? t("slashSkills")
      : o.kind === "clear"
        ? t("slashClear")
        : o.kind === "compact"
          ? t("slashCompact")
          : o.description;
  return (
    <div
      role="listbox"
      aria-label={t("slashMenuLabel")}
      className="absolute right-0 bottom-full left-0 z-20 mb-2 max-h-72 overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 shadow-lg"
    >
      {options.map((o, i) => (
        <button
          key={`${o.kind}:${o.command}`}
          type="button"
          role="option"
          aria-selected={i === active}
          onMouseEnter={() => onHover(i)}
          // Keep the focus in the textarea, so typing goes on.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(o)}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left",
            i === active ? "bg-accent" : "hover:bg-accent/60",
          )}
        >
          {o.kind === "skills" ? (
            <Sparkles className="h-4 w-4 shrink-0 text-muted-foreground" />
          ) : o.kind === "clear" ? (
            <Eraser className="h-4 w-4 shrink-0 text-muted-foreground" />
          ) : o.kind === "compact" ? (
            <Minimize2 className="h-4 w-4 shrink-0 text-muted-foreground" />
          ) : (
            <Wand2 className="h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <span className="shrink-0 font-mono text-[12.5px]">/{o.command}</span>
          <span className="min-w-0 truncate text-[12px] text-muted-foreground">{describe(o)}</span>
        </button>
      ))}
    </div>
  );
}

type RegistrySkill = { id: string; name: string; installs: number; source: string };

function useDebounced(value: string, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}


/** /skills: switch library skills on and off for this bot, or install one from skills.sh. */
export function BotSkillsDialog({
  botId,
  botName,
  projectName,
  open,
  onOpenChange,
}: {
  botId: string;
  botName: string;
  /** A project's Nexus chat: the skills are the project's, used in every message. */
  projectName?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT("bots");
  const { toast } = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"library" | "install">("library");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query.trim(), 300);

  const skills = useBotSkills(botId);
  const done = (r: { skills: BotSkill[] }) => {
    qc.setQueryData(botSkillsKey(botId), r.skills);
    qc.invalidateQueries({ queryKey: ["skills"] });
  };
  const failed = (title: string) => (err: unknown) =>
    toast({ title, description: err instanceof Error ? err.message : undefined, variant: "destructive" });

  const toggle = useMutation({
    mutationFn: (s: BotSkill) => {
      const on = new Set((skills.data ?? []).filter((x) => x.loaded).map((x) => x.id));
      if (s.loaded) on.delete(s.id);
      else on.add(s.id);
      return setBotSkills(botId, [...on]);
    },
    onSuccess: done,
    onError: failed(t("skillsChangeFailed")),
  });
  const install = useMutation({
    mutationFn: (id: string) => installBotSkill(botId, id),
    onSuccess: (r, id) => {
      done(r);
      const name = id.split("/").pop();
      toast(
        projectName
          ? {
              title: t("skillsInstalledProject", { skill: name ?? "", project: projectName }),
              description: t("skillsInstalledProjectHint", { skill: name ?? "" }),
            }
          : {
              title: t("skillsInstalledBot", { skill: name ?? "", name: botName }),
              description: t("skillsInstalledBotHint", { skill: name ?? "" }),
            },
      );
    },
    onError: failed(t("skillsInstallFailed")),
  });

  const results = useQuery({
    queryKey: ["skills-registry", debounced],
    queryFn: async () => {
      const res = await fetch(`/api/skills/registry?q=${encodeURIComponent(debounced)}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? t("skillsSearchFailed"));
      return body.skills as RegistrySkill[];
    },
    enabled: open && tab === "install" && debounced.length >= 2,
    staleTime: 60_000,
  });

  const list = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const all = [...(skills.data ?? [])].sort((a, b) => Number(b.loaded) - Number(a.loaded) || a.name.localeCompare(b.name));
    return q ? all.filter((s) => `${s.name} ${s.description ?? ""}`.toLowerCase().includes(q)) : all;
  }, [skills.data, filter]);
  const names = new Set((skills.data ?? []).map((s) => s.name.toLowerCase()));
  const loadedCount = (skills.data ?? []).filter((s) => s.loaded).length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] flex-col gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("skillsTitle", { name: projectName || botName })}</DialogTitle>
          <DialogDescription>
            {projectName
              ? t("skillsProjectIntro")
              : t("skillsBotIntro")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-1 rounded-full bg-muted p-0.5 text-[12.5px]">
          {(
            [
              ["library", loadedCount ? t("skillsTabLibraryLoaded", { count: loadedCount }) : t("skillsTabLibrary")],
              ["install", t("skillsTabInstall")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                "flex-1 rounded-full px-3 py-1",
                tab === id ? "bg-background font-medium shadow-sm" : "text-muted-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "library" ? (
          <>
            <div className="relative">
              <Search className="absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("skillsFilter")} className="pl-8" />
            </div>
            <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
              {skills.isLoading && <Loader2 className="mx-auto my-6 h-4 w-4 animate-spin text-muted-foreground" />}
              {skills.data && list.length === 0 && (
                <p className="py-6 text-center text-[12.5px] text-muted-foreground">
                  {filter ? t("skillsNoMatch") : t("skillsLibraryEmpty")}
                </p>
              )}
              {list.map((s) => (
                <label
                  key={s.id}
                  className="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-accent/50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-[12.5px]">{s.name}</span>
                    {s.description && (
                      <span className="line-clamp-2 block text-[12px] text-muted-foreground">{s.description}</span>
                    )}
                  </span>
                  <Switch
                    checked={s.loaded}
                    disabled={toggle.isPending}
                    onCheckedChange={() => toggle.mutate(s)}
                    aria-label={t("skillsLoadLabel", { skill: s.name })}
                    className="mt-0.5"
                  />
                </label>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="relative">
              <Search className="absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("skillsSearchPlaceholder")}
                className="pl-8"
              />
            </div>
            <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
              {debounced.length < 2 && (
                <p className="py-6 text-center text-[12.5px] text-muted-foreground">{t("skillsTypeTwo")}</p>
              )}
              {results.isFetching && <Loader2 className="mx-auto my-6 h-4 w-4 animate-spin text-muted-foreground" />}
              {results.error && (
                <p className="py-6 text-center text-[12.5px] text-destructive">{(results.error as Error).message}</p>
              )}
              {results.data?.length === 0 && (
                <p className="py-6 text-center text-[12.5px] text-muted-foreground">{t("skillsNothingFound")}</p>
              )}
              {results.data?.map((r) => {
                const have = names.has(r.name.toLowerCase());
                const busy = install.isPending && install.variables === r.id;
                return (
                  <div key={r.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-accent/50">
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-[12.5px]">{r.name}</span>
                      <span className="block truncate text-[11.5px] text-muted-foreground">
                        {t("skillsInstalls", {
                          source: r.source,
                          installs: new Intl.NumberFormat(t.locale, { notation: "compact", maximumFractionDigits: 1 }).format(r.installs),
                        })}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={install.isPending}
                      onClick={() => install.mutate(r.id)}
                      className="flex shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-[12px] hover:bg-accent disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                      {have ? t("skillsLoad") : t("skillsInstallLoad")}
                    </button>
                  </div>
                );
              })}
            </div>
            <p className="text-[11.5px] text-muted-foreground">
              {t("skillsInstallFooter")}
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
