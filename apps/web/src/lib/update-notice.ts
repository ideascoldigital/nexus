import type { AutoUpdateState } from "@/lib/auto-update";

/**
 * What the native app's update notice shows for the auto-updater's state
 * (components/layout/update-ready-notice.tsx), or null for nothing. A state
 * without a release tag has nothing to name, so it shows nothing.
 */
export function noticeFor(state: AutoUpdateState | null): "downloading" | "installed" | "failed" | null {
  if (!state?.tag) return null;
  if (state.phase === "downloading") return "downloading";
  if (state.phase === "installed") return "installed";
  if (state.phase === "error") return "failed";
  return null;
}

