/**
 * What the menu-bar panel says about consumption: tokens and cost of the runs
 * Nexus made, today and over the last week, and who spent them. Pure — the
 * route reads the runs; tests feed them in.
 */

export type UsageRun = {
  createdAt: Date;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  model: string | null;
  /** Who ran it: the project's name, or the bot's. */
  source: string;
};

export type UsageTotals = {
  runs: number;
  costUsd: number;
  /** Fresh tokens: what was sent and what came back. */
  input: number;
  output: number;
  /** Served from / written to the prompt cache: cheap, listed apart. */
  cacheRead: number;
  cacheWrite: number;
  /** Runs that did not report their tokens (before they were kept). */
  untracked: number;
};

export type UsageDay = { day: string; costUsd: number; tokens: number };
export type UsageRow = { name: string; runs: number; costUsd: number; tokens: number };

export type TrayUsage = {
  today: UsageTotals;
  week: UsageTotals;
  days: UsageDay[];
  bySource: UsageRow[];
  byModel: UsageRow[];
};

const empty = (): UsageTotals => ({ runs: 0, costUsd: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, untracked: 0 });

/** YYYY-MM-DD in the host's timezone. */
export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Midnight, `back` days before `now`'s day, host timezone. */
export function startOfDay(now: Date, back = 0): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
}

function add(t: UsageTotals, r: UsageRun) {
  t.runs += 1;
  t.costUsd += r.costUsd ?? 0;
  if (r.inputTokens === null && r.outputTokens === null) t.untracked += 1;
  t.input += r.inputTokens ?? 0;
  t.output += r.outputTokens ?? 0;
  t.cacheRead += r.cacheReadTokens ?? 0;
  t.cacheWrite += r.cacheWriteTokens ?? 0;
}

const fresh = (r: UsageRun) => (r.inputTokens ?? 0) + (r.outputTokens ?? 0);

function top(map: Map<string, UsageRow>, n: number): UsageRow[] {
  return [...map.values()]
    .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens)
    .slice(0, n);
}

/** Today's, this week's (today and the six days before) and the breakdowns. */
export function summarizeUsage(runs: UsageRun[], now: Date = new Date()): TrayUsage {
  const todayKey = localDay(now);
  const weekStart = startOfDay(now, 6).getTime();
  const today = empty();
  const week = empty();
  const days: UsageDay[] = [];
  const byDay = new Map<string, UsageDay>();
  for (let i = 6; i >= 0; i--) {
    const d: UsageDay = { day: localDay(startOfDay(now, i)), costUsd: 0, tokens: 0 };
    days.push(d);
    byDay.set(d.day, d);
  }
  const bySource = new Map<string, UsageRow>();
  const byModel = new Map<string, UsageRow>();
  for (const r of runs) {
    if (r.createdAt.getTime() < weekStart) continue;
    const key = localDay(r.createdAt);
    add(week, r);
    const d = byDay.get(key);
    if (d) {
      d.costUsd += r.costUsd ?? 0;
      d.tokens += fresh(r);
    }
    if (key !== todayKey) continue;
    add(today, r);
    for (const [map, name] of [
      [bySource, r.source],
      [byModel, r.model ?? "—"],
    ] as const) {
      const row = map.get(name) ?? { name, runs: 0, costUsd: 0, tokens: 0 };
      row.runs += 1;
      row.costUsd += r.costUsd ?? 0;
      row.tokens += fresh(r);
      map.set(name, row);
    }
  }
  return { today, week, days, bySource: top(bySource, 5), byModel: top(byModel, 4) };
}
