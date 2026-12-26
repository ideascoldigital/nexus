// What the desktop shell shows outside the window: the menu bar / system tray
// item, its menu, and the Dock badge. This file is the pure part — raw numbers
// in, the exact strings the shell prints out — so the wording is testable
// without a machine in a particular state. The route collects the numbers; the
// shell (apps/native, `set_status`) only draws what it is given.

export type Density = "minimal" | "normal";

export type StatusInput = {
  /** Conversations and runs working right now. */
  conversations: { name: string; where: string }[];
  /** Conversations whose last reply waits for the user. */
  needsYou: number;
  sandboxes: { name: string; provider: string; hours: number }[];
  /** This server process, as a fraction of one core ×100 (can pass 100). */
  cpuPercent: number | null;
  rssBytes: number;
  density: Density;
  /** Tell the user about a cloud sandbox left on for hours. */
  notifySandbox: boolean;
};

/** ok: nothing asks for you. warn: something does. alert: something failed or hit a limit. */
export type Level = "ok" | "warn" | "alert";

export type TrayAlert = { key: string; title: string; body: string };

export type StatusSummary = {
  /** Text next to the menu bar icon (macOS). */
  title: string;
  /** Hover text, which is all Windows and Linux trays have. */
  tooltip: string;
  /** Colours the icon: the system tint when ok, amber for warn, red for alert. */
  level: Level;
  /** Dock badge: conversations working. 0 clears it. */
  badge: number;
  /** Worth a system notification, once each (the key says which). */
  alerts: TrayAlert[];
};

/** A cloud sandbox left on this long is worth a nudge: it bills by the hour. */
export const CLOUD_SANDBOX_HOURS = 4;
const CLOUD = new Set(["civo", "aws"]);

/** Longest line before it is cut. */
const MAX_LINE = 48;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

export function clip(text: string, max = MAX_LINE): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}

export function buildStatusSummary(input: StatusInput): StatusSummary {
  const working = input.conversations.length;
  const sandboxes = input.sandboxes.length;
  const cpu = input.cpuPercent === null ? "—" : `${Math.round(input.cpuPercent)}%`;
  const mem = formatBytes(input.rssBytes);

  const longCloud = input.sandboxes.filter((s) => CLOUD.has(s.provider) && s.hours >= CLOUD_SANDBOX_HOURS);
  const level: Level = input.needsYou > 0 || longCloud.length > 0 ? "warn" : "ok";

  // The bar is crowded: minimal is the icon plus the one number that asks for
  // you (or the working count); normal adds sandboxes and this app's load.
  let title: string;
  if (input.density === "minimal") {
    const n = input.needsYou > 0 ? input.needsYou : working;
    title = n > 0 ? String(n) : "";
  } else {
    title = [String(working + input.needsYou), ...(sandboxes > 0 ? [`${sandboxes} sb`] : []), `${cpu} / ${mem}`].join(" · ");
  }

  const tooltip = [
    working === 0 ? "Nexus — idle" : `Nexus — ${working} working`,
    ...(input.needsYou > 0 ? [`${input.needsYou} waiting for you`] : []),
    ...input.conversations.slice(0, 3).map((c) => `  • ${clip(`${c.name} — ${c.where}`, 40)}`),
    ...(working > 3 ? [`  +${working - 3} more`] : []),
    `Sandboxes: ${sandboxes === 0 ? "none" : sandboxes}`,
    `CPU ${cpu} · ${mem}`,
  ].join("\n");

  const alerts: TrayAlert[] = [];
  if (input.notifySandbox) {
    for (const s of longCloud) {
      alerts.push({
        key: `sandbox:${s.name}`,
        title: "Sandbox still running",
        body: `${s.name} (${s.provider}) has been on for ${Math.floor(s.hours)} h.`,
      });
    }
  }
  return { title, tooltip, level, badge: working, alerts };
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
