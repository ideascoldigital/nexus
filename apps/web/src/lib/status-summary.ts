// What the desktop shell shows outside the window: the menu bar / system tray
// item, its menu, and the Dock badge. This file is the pure part — raw numbers
// in, the exact strings the shell prints out — so the wording is testable
// without a machine in a particular state. The route collects the numbers; the
// shell (apps/native, `set_status`) only draws what it is given.

export type StatusInput = {
  /** Conversations and runs working right now. */
  conversations: { name: string; where: string }[];
  /** USD spent on Claude since midnight, from the runs that settled today. */
  claudeSpendToday: number;
  sandboxes: { name: string; provider: string }[];
  /** This server process, as a fraction of one core ×100 (can pass 100). */
  cpuPercent: number | null;
  rssBytes: number;
};

export type StatusLine = { kind: "header" | "item"; text: string };

export type StatusSummary = {
  /** Text next to the menu bar icon (macOS). Empty when idle: icon only. */
  title: string;
  /** Hover text, which is all Windows and Linux trays have. */
  tooltip: string;
  /** The menu, top to bottom. */
  lines: StatusLine[];
  /** Dock badge: conversations working. 0 clears it. */
  badge: number;
};

/** Longest menu line before it is cut: a menu is not a place for paragraphs. */
const MAX_LINE = 48;
/** Rows shown per section; the rest become "+N more". */
const MAX_ROWS = 5;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

export function formatUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  return n < 10 ? `$${n.toFixed(2)}` : `$${Math.round(n)}`;
}

export function clip(text: string, max = MAX_LINE): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}

function rows(section: string[], more: string): StatusLine[] {
  const shown = section.slice(0, MAX_ROWS).map((text): StatusLine => ({ kind: "item", text }));
  if (section.length > MAX_ROWS) shown.push({ kind: "item", text: more.replace("{n}", String(section.length - MAX_ROWS)) });
  return shown;
}

export function buildStatusSummary(input: StatusInput): StatusSummary {
  const working = input.conversations.length;
  const sandboxes = input.sandboxes.length;
  const cpu = input.cpuPercent === null ? "—" : `${Math.round(input.cpuPercent)}%`;
  const mem = formatBytes(input.rssBytes);

  const parts: string[] = [];
  if (working > 0) parts.push(String(working));
  if (sandboxes > 0) parts.push(`${sandboxes} sb`);
  // Idle Nexus stays an icon: a number that never changes is noise in a bar
  // everything else already crowds.
  const title = parts.join(" · ");

  const lines: StatusLine[] = [
    { kind: "header", text: `Active conversations · ${working}` },
    ...(working === 0
      ? [{ kind: "item", text: "Nothing running" } as StatusLine]
      : rows(
          input.conversations.map((c) => clip(`${c.name} — ${c.where}`)),
          "+{n} more",
        )),
    { kind: "header", text: "Claude" },
    { kind: "item", text: `Spent today · ${formatUsd(input.claudeSpendToday)}` },
    { kind: "header", text: `Sandboxes · ${sandboxes}` },
    ...(sandboxes === 0
      ? [{ kind: "item", text: "None running" } as StatusLine]
      : rows(
          input.sandboxes.map((s) => clip(`${s.name} (${s.provider})`)),
          "+{n} more",
        )),
    { kind: "header", text: "This app" },
    { kind: "item", text: `CPU ${cpu} · Memory ${mem}` },
  ];

  const tooltip = `Nexus — ${working} working, ${sandboxes} sandbox${sandboxes === 1 ? "" : "es"}, CPU ${cpu}, ${mem}`;
  return { title, tooltip, lines, badge: working };
}

/** CPU % of one core between two samples of `process.cpuUsage()`. Pure. */
export function cpuPercent(
  before: { user: number; system: number; atMs: number },
  after: { user: number; system: number; atMs: number },
): number | null {
  const wallMs = after.atMs - before.atMs;
  if (wallMs <= 0) return null;
  const cpuMs = (after.user - before.user + (after.system - before.system)) / 1000;
  if (cpuMs < 0) return null;
  return (cpuMs / wallMs) * 100;
}
