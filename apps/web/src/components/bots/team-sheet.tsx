"use client";

// What a team's bots share (spec 43), opened from the "from the team" chip in a
// bot's panel. A dialog, not a section: the grouping and this sheet are both
// derived, and both exist only while a team does.
//
// What it shows is saved where it already was — the channel in its connector,
// the routine on its bot, the quota in its counter. What it *edits* is only the
// handful of numbers that live in the team's own definition and nowhere else
// (the quota, the cadence, the breaker), so a job or an instruction is never
// editable in two places: those are edited on the bot, which the names open.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";

import { BotAvatar } from "@/components/bots/bot-avatar";
import { useTeamMove } from "@/components/bots/team-membership";
import { SimpleSelect } from "@/components/ui/simple-select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/i18n/provider";
import { isSetupChat, isTeamChat } from "@/lib/bot-groups";
import type { LimitEdit } from "@/lib/bot-teams";
import type { BotShape } from "@/lib/bot-shapes";
import { cn } from "@/lib/utils";
import { getBots } from "@/services/bots";
import { deleteTeam, exportTeamUrl, getTeamDetail, getTeams, updateTeamLimits } from "@/services/teams-api";

type Props = { teamId: string | null; onClose: () => void; onPickBot?: (botId: string) => void };

const n = (v: unknown) => (typeof v === "number" ? v : undefined);

/** Which row is open. One at a time: two half-filled forms is two ways to lose an edit. */
type OpenRow = "quota" | "cadence" | "breaker" | null;

export function TeamSheet({ teamId, onClose, onPickBot }: Props) {
  const t = useT("teams");
  const tc = useT("common");
  const qc = useQueryClient();
  const [open, setOpen] = useState<OpenRow>(null);
  const [confirming, setConfirming] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["team", teamId],
    queryFn: () => getTeamDetail(teamId!),
    enabled: Boolean(teamId),
  });

  // Who could join (D-136): this workspace's bots that are not here yet, a
  // team's own chat and a chat that built nothing yet left out.
  const { move, pending: moving, confirm } = useTeamMove();
  const { data: bots } = useQuery({ queryKey: ["bots"], queryFn: getBots, enabled: Boolean(teamId), staleTime: 10_000 });
  const { data: teams } = useQuery({ queryKey: ["teams"], queryFn: getTeams, enabled: Boolean(teamId), staleTime: 60_000 });
  const candidates = useMemo(() => {
    const teamName = new Map((teams ?? []).map((s) => [s.id, s.name]));
    return (bots ?? [])
      .filter((b) => b.teamId !== teamId && !isTeamChat(b) && !isSetupChat(b))
      .map((b) => ({
        value: b.id,
        label: b.name,
        description: b.teamId
          ? t("sheetAddBotFrom", { team: teamName.get(b.teamId) ?? "…" })
          : b.kind === "nexus"
            ? t("sheetAddBotProject")
            : undefined,
      }));
  }, [bots, teams, teamId, t]);

  const save = useMutation({
    mutationFn: (edit: LimitEdit) => updateTeamLimits(teamId!, edit),
    onSuccess: (fresh) => {
      qc.setQueryData(["team", teamId], fresh);
      setOpen(null);
    },
  });

  const remove = useMutation({
    mutationFn: (bots: "delete" | "keep") => deleteTeam(teamId!, { bots }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams"] });
      qc.invalidateQueries({ queryKey: ["bots"] });
      close();
    },
  });

  function close() {
    setConfirming(false);
    remove.reset();
    onClose();
  }

  const channel = data?.limits.channels[0];
  const source = data?.limits.sources[0];
  const channelLimits = channel?.limits ?? {};
  const sourceLimits = source?.limits ?? {};
  const stop = channel?.stop_if;

  const row = (which: Exclude<OpenRow, null>) => ({
    open: open === which,
    onOpen: () => {
      save.reset();
      setOpen(open === which ? null : which);
    },
    onCancel: () => setOpen(null),
    onSave: (edit: LimitEdit) => save.mutate(edit),
    saving: save.isPending,
    error: open === which ? (save.error?.message ?? null) : null,
  });

  return (
    <Dialog open={Boolean(teamId)} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{data?.name ?? t("sheetTitleFallback")}</DialogTitle>
        </DialogHeader>

        {isLoading || !data ? (
          <Loader2 className="mx-auto my-8 h-4 w-4 animate-spin text-muted-foreground" />
        ) : (
          <div className="min-w-0 space-y-5 text-[13px]">
            {data.tagline && <p className="text-[12.5px] text-muted-foreground">{data.tagline}</p>}

            <section>
              <h3 className="pb-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                {t("sheetWhatTheyShare")}
              </h3>
              <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                <Row
                  what={data.channel ? t("sheetChannel", { label: data.channel.label }) : t("sheetChannelNotPicked")}
                  where={data.channel?.note ?? t("sheetChannelNoneHint")}
                  action={data.channel?.caps.browser && data.channelBot ? t("sheetChannelHeldBy", { name: data.channelBot.name }) : ""}
                  onAction={data.channel?.caps.browser && data.channelBot ? () => onPickBot?.(data.channelBot!.id) : undefined}
                />
                {/* A browser channel is not a connector to configure: it is their
                    phone linked to one bot's browser. Say where that happens. */}
                {data.channel?.caps.browser && data.channelBot ? (
                  <Row
                    what={t("sheetSignedInFrom", { name: data.channelBot.name })}
                    where={t("sheetSignInHow", {
                      name: data.channelBot.name,
                      site: data.channel.url?.replace(/^https:\/\//, "") ?? t("sheetTheSite"),
                    })}
                    action={tc("open")}
                    onAction={() => onPickBot?.(data.channelBot!.id)}
                  />
                ) : null}
                {data.store ? (
                  <Row
                    what={t("sheetSheet", { name: data.store.name })}
                    where={data.store.tabs.map((tab) => tab.name).join(" · ")}
                    action={data.sheetId ? t("sheetOpenInSheets") : t("sheetNotCreated")}
                    href={data.sheetId ? `https://docs.google.com/spreadsheets/d/${data.sheetId}` : undefined}
                  />
                ) : null}
                {n(sourceLimits.new_rows_per_day) !== undefined && (
                  <Row
                    what={t("sheetCap", { n: n(sourceLimits.new_rows_per_day) ?? "" })}
                    where={
                      data.today.length
                        ? t("sheetCapCountedToday", {
                            today: data.today.map((x) => `${x.source} ${x.used}`).join(", "),
                          })
                        : t("sheetCapCounted")
                    }
                    action={tc("change")}
                    fields={[
                      { key: "newRowsPerDay", label: t("sheetFieldNewRowsPerDay"), value: String(n(sourceLimits.new_rows_per_day) ?? "") },
                    ]}
                    extra={{ sourceId: source?.id }}
                    {...row("quota")}
                  />
                )}
                {n(channelLimits.max_touches) !== undefined && (
                  <Row
                    what={
                      n(channelLimits.per_prospect_per_day)
                        ? t("sheetCadencePerDay", {
                            max: n(channelLimits.max_touches) ?? "",
                            perDay: n(channelLimits.per_prospect_per_day) ?? "",
                          })
                        : t("sheetCadence", { max: n(channelLimits.max_touches) ?? "" })
                    }
                    where={`${typeof channelLimits.hours === "string" ? t("sheetOnlyBetween", { hours: channelLimits.hours }) : t("sheetAnyTime")}${
                      typeof channelLimits.pause_between_actions === "string"
                        ? ` · ${t("sheetPauseBetween", { pause: channelLimits.pause_between_actions })}`
                        : ""
                    }`}
                    action={tc("change")}
                    fields={[
                      { key: "maxTouches", label: t("sheetFieldMaxTouches"), value: String(n(channelLimits.max_touches) ?? "") },
                      { key: "perProspectPerDay", label: t("sheetFieldPerDay"), value: String(n(channelLimits.per_prospect_per_day) ?? "") },
                      {
                        key: "hours",
                        label: t("sheetFieldHours"),
                        value: typeof channelLimits.hours === "string" ? channelLimits.hours : "",
                        kind: "text",
                        placeholder: "08:00-12:00",
                        hint: t("sheetFieldHoursHint"),
                      },
                      {
                        key: "pause",
                        label: t("sheetFieldPause"),
                        value: typeof channelLimits.pause_between_actions === "string" ? channelLimits.pause_between_actions : "",
                        kind: "text",
                        placeholder: "5m",
                        hint: t("sheetFieldPauseHint"),
                      },
                    ]}
                    extra={{ channelId: channel?.id }}
                    {...row("cadence")}
                  />
                )}
                {stop ? (
                  <Row
                    what={t("sheetBreaker")}
                    where={t("sheetBreakerWhere", { n: stop.replies_in_last, equals: stop.equals })}
                    action={tc("change")}
                    fields={[{ key: "stopAfter", label: t("sheetFieldStopAfter"), value: String(stop.replies_in_last) }]}
                    extra={{ channelId: channel?.id }}
                    note={t("sheetBreakerNote")}
                    {...row("breaker")}
                  />
                ) : null}
                <Row
                  what={t("sheetApproval")}
                  where={
                    data.channel && data.channel.caps.identity !== "business_account"
                      ? t("sheetApprovalAsYou")
                      : t("sheetApprovalOnCard")
                  }
                  action={t("sheetFixed")}
                />
              </dl>
              <p className="pt-2 text-[10.5px] leading-relaxed text-muted-foreground">
                {t("sheetChangesHold")}
              </p>
            </section>

            <section>
              <h3 className="pb-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                {t("sheetItsBots")}
              </h3>
              <div className="space-y-2">
                {data.bots.map((b) => {
                  const lead = isTeamChat({ ...b, teamId: data.id });
                  return (
                    <div key={b.id} className="group flex items-center gap-1 rounded-lg hover:bg-accent">
                      <button
                        type="button"
                        onClick={() => onPickBot?.(b.id)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 px-1 py-1 text-left"
                      >
                        <BotAvatar shape={b.shape as BotShape} color={b.color} size={22} />
                        <span className="min-w-0 flex-1 truncate">
                          <span className="font-medium">{b.name}</span>
                          {b.role ? <span className="text-muted-foreground"> — {b.role}</span> : null}
                        </span>
                        <span className="shrink-0 text-[10.5px] text-muted-foreground">
                          {lead
                            ? t("sheetKindTeamChat")
                            : b.kind === "nexus"
                              ? t("sheetKindProjectChat")
                              : b.kind === "assistant"
                                ? t("sheetKindAssistant")
                                : t("sheetKindComputer")}
                          {b.routines.length ? ` · ${t("sheetRoutines", { count: b.routines.length })}` : ""}
                        </span>
                      </button>
                      {!lead && (
                        <button
                          type="button"
                          disabled={moving}
                          onClick={() => move(b.id, null)}
                          aria-label={t("sheetRemoveFromTeam", { name: b.name })}
                          title={t("sheetRemoveFromTeam", { name: b.name })}
                          className="shrink-0 p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100 disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="pt-2">
                {candidates.length ? (
                  <SimpleSelect
                    size="sm"
                    value=""
                    placeholder={t("sheetAddBot")}
                    aria-label={t("sheetAddBot")}
                    disabled={moving}
                    options={candidates}
                    onChange={(botId) => botId && move(botId, data.id)}
                  />
                ) : (
                  <p className="text-[10.5px] text-muted-foreground">{t("sheetAddBotNone")}</p>
                )}
              </div>
              {confirm}
              {data.chain.length ? (
                <p className="pt-2 text-[11.5px] leading-relaxed">
                  {data.chain.join(" → ")}
                  <span className="block text-[10.5px] text-muted-foreground">
                    {t("sheetChainHint")}
                  </span>
                </p>
              ) : null}
              <p className="pt-2 text-[10.5px] leading-relaxed text-muted-foreground">
                {t("sheetBotsEditHint")}
              </p>
            </section>

            {data.measuredOn ? (
              <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                {t("sheetMeasuredOn", { date: data.measuredOn })}
              </p>
            ) : null}

            <div className="space-y-2">
              <a
                href={exportTeamUrl(data.id)}
                className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-semibold text-primary-foreground"
              >
                <Download className="h-3.5 w-3.5" />
                {t("sheetExport")}
              </a>
              <p className="text-center text-[10.5px] leading-relaxed text-muted-foreground">
                {t("sheetExportHint")}
              </p>
            </div>

            {/* Undoing a team is two different things, and which one you meant
                is not guessable: the grouping is cheap to lose, the bots inside
                it are not. Both are offered, spelled out, behind one step. */}
            <div className="border-t border-border pt-4">
              {confirming ? (
                <div className="space-y-2">
                  <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                    {t("sheetDeleteIntro", { count: data.bots.length, name: data.name })}
                  </p>
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate("delete")}
                    className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-destructive px-4 text-[13px] font-semibold text-destructive-foreground disabled:opacity-60"
                  >
                    {remove.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    {t("sheetDeleteTeamAndBots", { count: data.bots.length })}
                  </button>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={remove.isPending}
                      onClick={() => remove.mutate("keep")}
                      className="min-h-9 flex-1 rounded-lg border border-border px-3 text-[12.5px] disabled:opacity-60"
                    >
                      {t("sheetUngroup")}
                    </button>
                    <button
                      type="button"
                      disabled={remove.isPending}
                      onClick={() => {
                        remove.reset();
                        setConfirming(false);
                      }}
                      className="min-h-9 rounded-lg px-3 text-[12.5px] text-muted-foreground hover:bg-accent"
                    >
                      {tc("cancel")}
                    </button>
                  </div>
                  {remove.error ? <p className="text-[11.5px] text-destructive">{remove.error.message}</p> : null}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  className="text-[11.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  {t("sheetDeleteTeam")}
                </button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

type Field = {
  key: keyof LimitEdit;
  label: string;
  value: string;
  kind?: "number" | "text";
  placeholder?: string;
  hint?: string;
};

type RowProps = {
  what: string;
  where: string;
  action: string;
  href?: string;
  /** Makes the row a button that does this, for an action that is not an edit. */
  onAction?: () => void;
  /** Given these, the action becomes a button and the row opens into a form. */
  fields?: Field[];
  /** Which channel or source the edit is for, so a second one is never touched. */
  extra?: Partial<LimitEdit>;
  note?: string;
  open?: boolean;
  onOpen?: () => void;
  onCancel?: () => void;
  onSave?: (edit: LimitEdit) => void;
  saving?: boolean;
  error?: string | null;
};

function Row({ what, where, action, href, onAction, fields, extra, note, open, onOpen, onCancel, onSave, saving, error }: RowProps) {
  const tc = useT("common");
  const label = (
    <>
      <dt className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px]">{what}</span>
        <span className="block truncate text-[11px] text-muted-foreground">{where}</span>
      </dt>
      <dd className={cn("shrink-0 text-[11.5px]", fields || onAction ? "text-foreground underline-offset-2 group-hover:underline" : "text-muted-foreground")}>
        {open ? tc("cancel") : action}
      </dd>
    </>
  );

  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className="flex items-center gap-3 px-3 py-2.5 hover:bg-accent">
        {label}
      </a>
    );
  }
  // Wrapped, not bare: a <dl>'s children are <div>s holding the <dt>/<dd> pair.
  if (onAction) {
    return (
      <div>
        <button type="button" onClick={onAction} className="group flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-accent">
          {label}
        </button>
      </div>
    );
  }
  if (!fields) return <div className="flex items-center gap-3 px-3 py-2.5">{label}</div>;

  return (
    <div>
      <button
        type="button"
        onClick={open ? onCancel : onOpen}
        className="group flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-accent"
      >
        {label}
      </button>
      {open ? (
        <LimitForm fields={fields} extra={extra} note={note} error={error} saving={saving} onSave={onSave!} onCancel={onCancel!} />
      ) : null}
    </div>
  );
}

function LimitForm({
  fields,
  extra,
  note,
  error,
  saving,
  onSave,
  onCancel,
}: {
  fields: Field[];
  extra?: Partial<LimitEdit>;
  note?: string;
  error?: string | null;
  saving?: boolean;
  onSave: (edit: LimitEdit) => void;
  onCancel: () => void;
}) {
  const tc = useT("common");
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.value])),
  );

  const submit = () => {
    const edit: Record<string, unknown> = { ...extra };
    for (const f of fields) {
      const raw = (values[f.key] ?? "").trim();
      // A text field left empty clears its setting; a number left empty is not a change.
      if (f.kind === "text") edit[f.key] = raw === "" ? null : raw;
      else if (raw !== "") edit[f.key] = Number(raw);
    }
    onSave(edit as LimitEdit);
  };

  return (
    <div className="border-t border-border bg-muted/30 px-3 py-3">
      <div className="space-y-2.5">
        {fields.map((f) => (
          <label key={f.key} className="flex items-center gap-3">
            <span className="min-w-0 flex-1 text-[11.5px] text-muted-foreground">
              {f.label}
              {f.hint ? <span className="block text-[10px] opacity-70">{f.hint}</span> : null}
            </span>
            <input
              className="h-8 w-28 shrink-0 rounded-md border border-border bg-background px-2 text-[12.5px] tabular-nums outline-none focus:border-foreground/30"
              value={values[f.key] ?? ""}
              inputMode={f.kind === "text" ? "text" : "numeric"}
              placeholder={f.placeholder}
              onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
                if (e.key === "Escape") onCancel();
              }}
            />
          </label>
        ))}
      </div>
      {note ? <p className="pt-2.5 text-[10.5px] leading-relaxed text-muted-foreground">{note}</p> : null}
      {error ? <p className="pt-2.5 text-[11px] leading-relaxed text-destructive">{error}</p> : null}
      <div className="flex justify-end gap-2 pt-3">
        <button type="button" onClick={onCancel} className="h-8 rounded-md px-3 text-[12px] text-muted-foreground hover:bg-accent">
          {tc("cancel")}
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={saving}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-semibold text-primary-foreground disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
          {tc("save")}
        </button>
      </div>
    </div>
  );
}
