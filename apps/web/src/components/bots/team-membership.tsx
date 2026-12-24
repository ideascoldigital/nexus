"use client";

// Moving a bot in or out of a team (D-136): the "Team" field on a bot's and a
// project chat's settings, and the add/remove on the team's sheet. Only the
// grouping changes; the server decides what may move (bot-teams.ts
// membershipProblem) and says why not as a code, said here in the UI's language.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SimpleSelect } from "@/components/ui/simple-select";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { isSetupChat, isTeamChat, isProjectChat } from "@/lib/bot-groups";
import type { MembershipProblem } from "@/lib/bot-teams";
import { getTeams, setBotTeam, TeamMoveError } from "@/services/teams-api";

type MovableBot = { id: string; name: string; kind: string; teamId: string | null; projectId: string | null };

export function problemText(t: Translator<"teams">, p: MembershipProblem | undefined, fallback: string): string {
  if (!p) return fallback;
  switch (p.code) {
    case "teamChat":
      return t("problemTeamChat");
    case "setupChat":
      return t("problemSetupChat");
    case "otherWorkspace":
      return t("problemOtherWorkspace");
    case "nameTaken":
      return t("problemNameTaken", { team: p.team, name: p.name });
    case "channelOnly":
      return t("problemChannelOnly", { team: p.team, name: p.name });
    case "channelShared":
      return t("problemChannelShared", { team: p.team, name: p.name });
  }
}

/** The move, with the one refusal that only asks for a yes: the bot holding a channel another can carry. */
export function useTeamMove() {
  const t = useT("teams");
  const qc = useQueryClient();
  const { toast } = useToast();
  const [ask, setAsk] = useState<{ botId: string; teamId: string | null; name: string; team: string } | null>(null);

  const m = useMutation({
    mutationFn: (v: { botId: string; teamId: string | null; confirmed?: boolean }) =>
      setBotTeam(v.botId, v.teamId, { confirmed: v.confirmed }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bots"] });
      qc.invalidateQueries({ queryKey: ["teams"] });
      qc.invalidateQueries({ queryKey: ["team"] });
    },
    onError: (err, v) => {
      const problem = err instanceof TeamMoveError ? err.problem : undefined;
      if (problem?.code === "channelShared") {
        setAsk({ botId: v.botId, teamId: v.teamId, name: problem.name, team: problem.team });
        return;
      }
      toast({
        title: t("memberMoveFailed"),
        description: problemText(t, problem, err instanceof Error ? err.message : ""),
        variant: "destructive",
      });
    },
  });

  const confirm = (
    <ConfirmDialog
      open={ask !== null}
      onOpenChange={(open) => !open && setAsk(null)}
      title={t("memberChannelSharedTitle", { name: ask?.name ?? "", team: ask?.team ?? "" })}
      description={t("memberChannelSharedHint", { name: ask?.name ?? "", team: ask?.team ?? "" })}
      confirmLabel={t("memberMoveAnyway")}
      onConfirm={() => {
        if (ask) m.mutate({ botId: ask.botId, teamId: ask.teamId, confirmed: true });
        setAsk(null);
      }}
    />
  );

  return { move: (botId: string, teamId: string | null) => m.mutate({ botId, teamId }), pending: m.isPending, confirm };
}

/** The "Team" field: which team this bot is in, or none. */
export function TeamMembership({ bot }: { bot: MovableBot }) {
  const t = useT("teams");
  const { move, pending, confirm } = useTeamMove();
  const { data: teams } = useQuery({ queryKey: ["teams"], queryFn: getTeams, staleTime: 60_000 });

  if (isSetupChat(bot)) return null;
  if (isTeamChat(bot)) return <p className="text-[11.5px] leading-relaxed text-muted-foreground">{t("memberTeamChat")}</p>;

  return (
    <div className="space-y-1.5">
      <SimpleSelect
        aria-label={t("memberTitle")}
        value={bot.teamId ?? ""}
        emptyLabel={t("memberNone")}
        disabled={pending}
        options={(teams ?? []).map((s) => ({ value: s.id, label: s.name }))}
        onChange={(value) => move(bot.id, value || null)}
      />
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {isProjectChat(bot) ? t("memberProjectHint") : bot.teamId ? t("memberHintIn") : t("memberHintOut")}
      </p>
      {confirm}
    </div>
  );
}
