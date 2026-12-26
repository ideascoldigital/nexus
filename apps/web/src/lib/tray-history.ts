// A short memory of this server's CPU and memory for the popover's mini charts.
// The page that feeds the menu bar samples every few seconds whether or not the
// popover is open, so the charts have something to draw the moment it opens.

export type TraySample = { at: number; cpu: number | null; rss: number };

const MAX = 60;
const g = globalThis as unknown as { __nexusTrayHistory?: TraySample[] };

export function recordSample(sample: TraySample): void {
  const list = (g.__nexusTrayHistory ??= []);
  list.push(sample);
  if (list.length > MAX) list.splice(0, list.length - MAX);
}

export function trayHistory(): TraySample[] {
  return g.__nexusTrayHistory ?? [];
}
