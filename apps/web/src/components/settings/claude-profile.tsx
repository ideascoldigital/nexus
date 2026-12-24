"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/i18n/provider";

type Profile = { dir: string; label: string; has: string[] };
type ProfilesResponse = { profiles: Profile[]; selected: string };

/**
 * Which Claude Code configuration the Nexus chat runs with: its settings,
 * hooks, MCP servers, skills, agents and plugins — the same as a `claude`
 * session started with that folder.
 */
export function ClaudeProfileSection() {
  const qc = useQueryClient();
  const t = useT("settings");
  const info = useQuery({
    queryKey: ["claude-profiles"],
    queryFn: async (): Promise<ProfilesResponse> => {
      const res = await fetch("/api/claude-profiles", { cache: "no-store" });
      if (!res.ok) throw new Error(t("claudeProfileLoadFailed"));
      return res.json();
    },
  });
  const choose = useMutation({
    mutationFn: async (dir: string) => {
      const res = await fetch("/api/claude-profiles", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dir }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? t("claudeProfileSaveFailed"));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["claude-profiles"] }),
  });
  const profiles = info.data?.profiles ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="h-5 w-5" />
          {t("claudeProfileTitle")}
        </CardTitle>
        <CardDescription>
          {t.rich("claudeProfileDescription", undefined, { code: (c) => <code>{c}</code> })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {info.isLoading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("claudeProfileLooking")}
          </p>
        )}
        {info.isError && <p className="text-sm text-destructive">{(info.error as Error).message}</p>}
        {info.data && !profiles.length && (
          <p className="text-sm text-muted-foreground">
            {t.rich("claudeProfileNone", undefined, { code: (c) => <code>{c}</code> })}
          </p>
        )}
        <div className="flex flex-col gap-1">
          {profiles.map((p) => (
            <button
              key={p.dir}
              type="button"
              disabled={choose.isPending}
              onClick={() => choose.mutate(p.dir)}
              className={`flex items-center gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                p.dir === info.data?.selected ? "border-primary bg-accent" : "border-transparent hover:bg-accent/50"
              }`}
            >
              <span className="font-mono">{p.label}</span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">{p.has.join(" · ")}</span>
              {p.dir === info.data?.selected && (
                <span className="ml-auto text-[10px] tracking-wide text-muted-foreground uppercase">{t("claudeProfileInUse")}</span>
              )}
            </button>
          ))}
        </div>
        {choose.isError && <p className="text-sm text-destructive">{(choose.error as Error).message}</p>}
      </CardContent>
    </Card>
  );
}
