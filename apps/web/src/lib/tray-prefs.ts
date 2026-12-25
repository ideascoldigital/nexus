// What the menu bar item shows and tells about (the popover's "Configure what to
// show"). One JSON value under the `tray_prefs` setting; this file is the pure
// part so a bad or old value cannot break the bar.

import type { Density } from "@/lib/status-summary";

export const TRAY_PREFS_KEY = "tray_prefs";

export type TrayPrefs = {
  density: Density;
  notifySandbox: boolean;
};

export const DEFAULT_TRAY_PREFS: TrayPrefs = { density: "normal", notifySandbox: true };

export function parseTrayPrefs(raw: string | null | undefined): TrayPrefs {
  if (!raw) return DEFAULT_TRAY_PREFS;
  try {
    const j = JSON.parse(raw) as Partial<TrayPrefs>;
    return {
      density: j.density === "minimal" ? "minimal" : "normal",
      notifySandbox: j.notifySandbox !== false,
    };
  } catch {
    return DEFAULT_TRAY_PREFS;
  }
}
