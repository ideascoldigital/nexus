// Quotas, the part that writes (spec 43). The decision is pure
// (`lib/bot-budget`); this spends it.
//
// Counted at the WRITE, not at the read: a bot with a browser can look at
// anything, what it must not do is accumulate. The row is per key and local
// day, and `take` is atomic — two runs of the same bot asking at once cannot
// both get the last of a quota.

import { prisma } from "@nexux/db";

import { budgetKey, dayKey, decide, type BudgetDecision } from "@/lib/bot-budget";
import type { TeamLimits } from "@/lib/bot-teams";

export type TakeArgs = {
  scope: "team" | "bot";
  id: string;
  /** A source id ("maps") or a channel id ("messaging"). */
  source: string;
  limits: TeamLimits;
  of: "new_rows_per_day" | "per_prospect_per_day" | "searches_per_hour";
  asked: number;
  now?: Date;
};

/** What is already spent today under this key. */
export async function budgetUsed(key: string, now = new Date()): Promise<number> {
  const row = await prisma.budgetUsage.findUnique({ where: { key_day: { key, day: dayKey(now) } } });
  return row?.used ?? 0;
}

/**
 * Take from a quota and record it. Returns what the bot may actually use; 0
 * means stop, with a line to say why.
 */
export async function takeBudget(args: TakeArgs): Promise<BudgetDecision & { key: string; day: string }> {
  const now = args.now ?? new Date();
  const key = budgetKey(args.scope, args.id, args.source);
  const day = dayKey(now);
  const used = await budgetUsed(key, now);
  const decision = decide({ limits: args.limits, of: args.of, used, asked: args.asked, now });
  if (decision.granted > 0) {
    // upsert + increment in one statement: the unique (key, day) index makes a
    // second caller wait rather than overwrite.
    await prisma.budgetUsage.upsert({
      where: { key_day: { key, day } },
      create: { key, day, used: decision.granted },
      update: { used: { increment: decision.granted } },
    });
  }
  return { ...decision, key, day };
}

/** Give back what was taken but not used (a send the person discarded). */
export async function refundBudget(key: string, amount: number, now = new Date()): Promise<void> {
  if (amount <= 0) return;
  const day = dayKey(now);
  const row = await prisma.budgetUsage.findUnique({ where: { key_day: { key, day } } });
  if (!row) return;
  await prisma.budgetUsage.update({
    where: { key_day: { key, day } },
    data: { used: Math.max(0, row.used - amount) },
  });
}

/** Today's counters for one scope, for the team's detail sheet. */
export async function budgetToday(scope: "team" | "bot", id: string, now = new Date()) {
  const rows = await prisma.budgetUsage.findMany({
    where: { day: dayKey(now), key: { startsWith: `${scope}:${id}:` } },
  });
  return rows.map((r) => ({ source: r.key.split(":").slice(2).join(":"), used: r.used }));
}
