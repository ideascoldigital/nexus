"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { SimpleSelect } from "@/components/ui/simple-select";
import { useToast } from "@/hooks/use-toast";
import { getBotCallSettings, saveBotCallRules, type BotCallRules } from "@/services/bots";

const AUTO_OPTIONS = [
  { value: "default", label: "Like every bot", description: "The rules in Settings → Channels → Calls" },
  { value: "custom", label: "Its own rules", description: "When this bot's tasks call you, below" },
  { value: "off", label: "Only when it decides", description: "No automatic calls: it calls when you ask it to, or when it can't wait" },
];

/**
 * When this bot phones the user (D-123). Its tasks can call on their own —
 * like every bot, by its own rules, or never — and the bot can always call
 * with its call tool: "llámame cuando termine el deploy". Saved as it changes.
 */
export function BotCalls({ bot }: { bot: { id: string } }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const key = ["bot-calls", bot.id];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => getBotCallSettings(bot.id) });
  const save = useMutation({
    mutationFn: (rules: BotCallRules) => saveBotCallRules(bot.id, rules),
    onSuccess: (next) => qc.setQueryData(key, next),
    onError: (err) =>
      toast({ title: "Could not save", description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
  });
  const note = "rounded-lg border border-border bg-card/60 px-3 py-2 text-[12px] text-muted-foreground";
  if (isLoading || !data) return <div className={note}>Loading…</div>;
  if (!data.connected) {
    return <div className={note}>Set up phone calls in Settings → Channels → Calls, and this bot can call you.</div>;
  }
  if (!data.allowed) {
    return (
      <div className={note}>
        This bot can&apos;t call you: add it under &quot;Bots whose tasks call you&quot; in Settings → Channels → Calls.
      </div>
    );
  }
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
        <span className="text-[12px] text-muted-foreground">Its tasks call you</span>
        <SimpleSelect
          value={rules.auto}
          onChange={(v) => set(v === "custom" ? { auto: "custom", ...custom } : { auto: v as BotCallRules["auto"] })}
          options={AUTO_OPTIONS}
          disabled={save.isPending}
          aria-label="When its tasks call you"
        />
      </label>
      {rules.auto === "custom" && (
        <div className="space-y-2">
          {(
            [
              ["onFinished", "When a task finishes"],
              ["onNeedsInput", "When it needs your help"],
              ["onFailed", "When a task fails"],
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
            Only for tasks longer than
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
            min
          </label>
        </div>
      )}
      <p className="text-[11.5px] text-muted-foreground">
        It can also call you whenever you ask it to — &quot;llámame cuando termine el deploy&quot;, or in its standing
        instructions — and when something can&apos;t wait. At most one call a minute.
      </p>
    </div>
  );
}
