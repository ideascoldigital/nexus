"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { SimpleSelect } from "@/components/ui/simple-select";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import { getBotCallSettings, saveBotCallRules, type BotCallRules } from "@/services/bots";

/**
 * When this bot phones the user (D-123). Its tasks can call on their own —
 * like every bot, by its own rules, or never — and the bot can always call
 * with its call tool: "llámame cuando termine el deploy". Saved as it changes.
 */
export function BotCalls({ bot }: { bot: { id: string } }) {
  const t = useT("bots");
  const tc = useT("common");
  const { toast } = useToast();
  const qc = useQueryClient();
  const key = ["bot-calls", bot.id];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => getBotCallSettings(bot.id) });
  const save = useMutation({
    mutationFn: (rules: BotCallRules) => saveBotCallRules(bot.id, rules),
    onSuccess: (next) => qc.setQueryData(key, next),
    onError: (err) =>
      toast({ title: t("callsSaveFailed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
  const note = "rounded-lg border border-border bg-card/60 px-3 py-2 text-[12px] text-muted-foreground";
  if (isLoading || !data) return <div className={note}>{tc("loading")}</div>;
  if (!data.connected) {
    return <div className={note}>{t("callsSetUp")}</div>;
  }
  if (!data.allowed) {
    return (
      <div className={note}>
        {t("callsNotAllowed")}
      </div>
    );
  }
  const autoOptions = [
    { value: "default", label: t("callsAutoDefault"), description: t("callsAutoDefaultHint") },
    { value: "custom", label: t("callsAutoCustom"), description: t("callsAutoCustomHint") },
    { value: "off", label: t("callsAutoOff"), description: t("callsAutoOffHint") },
  ];
  const rules = data.rules;
  // Custom starts from the general rules, so switching to it changes nothing until you do.
  const custom = {
    onFinished: rules.onFinished ?? data.general.onFinished,
    onNeedsInput: rules.onNeedsInput ?? data.general.onNeedsInput,
    onFailed: rules.onFailed ?? data.general.onFailed,
    minMinutes: rules.minMinutes ?? data.general.minMinutes,
  };
  const set = (next: Partial<BotCallRules>) => save.mutate({ ...rules, ...(rules.auto === "custom" ? custom : {}), ...next } as BotCallRules);
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card/60 p-3">
      <label className="block space-y-1.5">
        <span className="text-[12px] text-muted-foreground">{t("callsTasksCallYou")}</span>
        <SimpleSelect
          value={rules.auto}
          onChange={(v) => set(v === "custom" ? { auto: "custom", ...custom } : { auto: v as BotCallRules["auto"] })}
          options={autoOptions}
          disabled={save.isPending}
          aria-label={t("callsWhenTasksCall")}
        />
      </label>
      {rules.auto === "custom" && (
        <div className="space-y-2">
          {(
            [
              ["onFinished", t("callsOnFinished")],
              ["onNeedsInput", t("callsOnNeedsInput")],
              ["onFailed", t("callsOnFailed")],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex cursor-pointer items-center gap-2.5 text-[13px]">
              <input
                type="checkbox"
                className="h-4 w-4 accent-foreground"
                checked={custom[k]}
                disabled={save.isPending}
                onChange={(e) => set({ [k]: e.target.checked })}
              />
              {label}
            </label>
          ))}
          <label className="flex items-center gap-2.5 text-[13px]">
            {t("callsMinBefore")}
            <input
              type="number"
              min={0}
              max={999}
              className="w-16 rounded-md border border-input bg-transparent px-2 py-1 text-[13px] outline-none focus:border-ring"
              defaultValue={custom.minMinutes}
              key={custom.minMinutes}
              onBlur={(e) => {
                const n = Math.max(0, Math.min(999, Math.floor(Number(e.target.value) || 0)));
                if (n !== custom.minMinutes) set({ minMinutes: n });
              }}
            />
            {t("callsMinAfter")}
          </label>
        </div>
      )}
      <p className="text-[11.5px] text-muted-foreground">
        {t("callsFooter")}
      </p>
    </div>
  );
}
