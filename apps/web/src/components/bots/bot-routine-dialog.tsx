"use client";

// Create or edit a routine by hand: what the bot does, and when. The bot can
// also create and change routines itself from the chat.

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SimpleSelect } from "@/components/ui/simple-select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import {
  cronFromSchedule,
  describeCron,
  scheduleFromCron,
  type RoutineFreq,
  type RoutineSchedule,
} from "@/lib/bot-routines";
import {
  createBotRoutine,
  deleteBotRoutine,
  runBotRoutine,
  updateBotRoutine,
  type BotListItem,
  type BotRoutine,
} from "@/services/bots";

const FREQS: RoutineFreq[] = ["day", "weekday", "week", "month", "hour", "custom"];

const freqLabel = (t: Translator<"bots">, freq: RoutineFreq) =>
  ({
    day: t("routineFreqDay"),
    weekday: t("routineFreqWeekday"),
    week: t("routineFreqWeek"),
    month: t("routineFreqMonth"),
    hour: t("routineFreqHour"),
    custom: t("routineFreqCustom"),
  })[freq];

/** 0 = Sunday, in the viewer's language (1 Jan 2023 was a Sunday). */
const weekdayName = (locale: string, i: number) =>
  new Date(2023, 0, 1 + i).toLocaleDateString(locale, { weekday: "long" });

const field =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-[13px] outline-none placeholder:text-muted-foreground focus:border-ring";

export function RoutineDialog({
  open,
  onOpenChange,
  bot,
  routine,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bot: BotListItem;
  /** Null to create one. */
  routine: BotRoutine | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[480px]">
        {open && (
          <RoutineForm key={routine?.id ?? "new"} bot={bot} routine={routine} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RoutineForm({
  bot,
  routine,
  onDone,
}: {
  bot: BotListItem;
  routine: BotRoutine | null;
  onDone: () => void;
}) {
  const t = useT("bots");
  const tc = useT("common");
  const { toast } = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState(routine?.name ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [prompt, setPrompt] = useState(routine?.prompt ?? "");
  const [schedule, setSchedule] = useState<RoutineSchedule>(() =>
    scheduleFromCron(routine?.cron ?? "0 9 * * 1"),
  );
  const cron = cronFromSchedule(schedule);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["bot-feed", bot.id] });
    qc.invalidateQueries({ queryKey: ["bots"] });
  };
  const onError = (title: string) => (err: unknown) =>
    toast({ title, description: err instanceof Error ? err.message : undefined, variant: "destructive" });

  const save = useMutation({
    mutationFn: () =>
      routine
        ? updateBotRoutine(bot.id, routine.id, { name: name.trim(), prompt: prompt.trim(), cron })
        : createBotRoutine(bot.id, { name: name.trim(), prompt: prompt.trim(), cron }),
    onSuccess: () => {
      refresh();
      onDone();
    },
    onError: onError(t("routineSaveFailed")),
  });
  const remove = useMutation({
    mutationFn: () => deleteBotRoutine(bot.id, routine!.id),
    onSuccess: () => {
      refresh();
      onDone();
    },
    onError: onError(t("routineDeleteFailed")),
  });
  const runNow = useMutation({
    mutationFn: () => runBotRoutine(bot.id, routine!.id),
    onSuccess: () => {
      refresh();
      onDone();
      toast({ title: t("routineOnIt", { name: bot.name }) });
    },
    onError: onError(t("routineRunFailed")),
  });

  const set = (patch: Partial<RoutineSchedule>) => setSchedule((s) => ({ ...s, ...patch }));
  const valid = name.trim() && prompt.trim() && cron.split(/\s+/).length === 5;

  return (
    <>
      <DialogHeader className="border-b border-border px-4 py-3.5">
        <DialogTitle className="text-[14px] font-semibold">{routine ? t("routineTitle") : t("routineCreateTitle")}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4 px-4 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save.mutate();
        }}
      >
        <label className="block space-y-1.5">
          <span className="text-[12px] text-muted-foreground">{tc("name")}</span>
          <input className={field} value={name} maxLength={120} autoFocus={!routine} onChange={(e) => setName(e.target.value)} placeholder={t("routineNamePlaceholder")} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-[12px] text-muted-foreground">{t("routinePromptLabel", { name: bot.name })}</span>
          <textarea
            className={`${field} min-h-28 resize-y`}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t("routinePromptPlaceholder")}
          />
        </label>
        <div className="space-y-1.5">
          <span className="text-[12px] text-muted-foreground">{t("routineWhen")}</span>
          <div className="flex flex-wrap gap-2">
            <SimpleSelect
              className="w-auto"
              value={schedule.freq}
              onChange={(v) => set({ freq: v as RoutineFreq })}
              options={FREQS.map((f) => ({ value: f, label: freqLabel(t, f) }))}
            />
            {schedule.freq === "week" && (
              <SimpleSelect
                className="w-auto"
                value={String(schedule.weekday)}
                onChange={(v) => set({ weekday: Number(v) })}
                options={Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: t("routineOnWeekday", { day: weekdayName(t.locale, i) }) }))}
              />
            )}
            {schedule.freq === "month" && (
              <SimpleSelect
                className="w-auto"
                value={String(schedule.monthDay)}
                onChange={(v) => set({ monthDay: Number(v) })}
                options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: t("routineOnMonthDay", { day: i + 1 }) }))}
              />
            )}
            {schedule.freq !== "custom" && schedule.freq !== "hour" && (
              <input type="time" className={`${field} w-auto`} value={schedule.time} onChange={(e) => set({ time: e.target.value })} />
            )}
            {schedule.freq === "custom" && (
              <input
                className={`${field} flex-1 font-mono`}
                value={schedule.cron}
                onChange={(e) => set({ cron: e.target.value })}
                placeholder="0 8 * * 1"
              />
            )}
          </div>
          <p className="text-[11.5px] text-muted-foreground">{t("routineLocalTime", { when: describeCron(cron) })}</p>
        </div>
        <button type="submit" hidden />
      </form>
      <DialogFooter className="m-0 flex-row items-center rounded-none border-t border-border bg-transparent px-4 py-3 sm:justify-between">
        <div className="flex gap-1">
          {routine && (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={remove.isPending}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {tc("delete")}
              </Button>
              <ConfirmDialog
                open={confirmDelete}
                onOpenChange={setConfirmDelete}
                title={t("routineDeleteConfirm", { name: routine.name })}
                onConfirm={() => remove.mutate()}
              />
              <Button variant="ghost" size="sm" disabled={runNow.isPending} onClick={() => runNow.mutate()}>
                <Play className="h-3.5 w-3.5" />
                {t("routineRunNow")}
              </Button>
            </>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" className="rounded-full px-4" onClick={onDone}>
            {tc("cancel")}
          </Button>
          <Button className="rounded-full px-4" disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {routine ? tc("save") : tc("create")}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
