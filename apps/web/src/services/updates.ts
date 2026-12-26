/**
 * Update check — client service for the statusbar. See `/api/updates`.
 */

import type { InstallResult } from "@/app/api/updates/install/route";
import type { RestartStatus } from "@/app/api/updates/restart/route";
import type { UpdateStatus } from "@/app/api/updates/route";
import type { AutoUpdateState } from "@/lib/auto-update";
import type { PrereleaseStatus } from "@/lib/prerelease";

export type { AutoUpdateState, InstallResult, PrereleaseStatus, UpdateStatus };

/**
 * Newest published release vs. this build. Null when the check cannot be
 * answered (no release yet, GitHub down, offline) — the statusbar just hides
 * the badge; an update check must never break the app under it.
 */
export async function checkUpdates(
  /** Skip the server's 30-minute release cache — pass after an update. */
  fresh = false,
): Promise<UpdateStatus | null> {
  try {
    const res = await fetch(`/api/updates${fresh ? "?fresh=1" : ""}`);
    // 204 = no release published yet — nothing to compare against.
    if (!res.ok || res.status === 204) return null;
    return (await res.json()) as UpdateStatus;
  } catch {
    return null;
  }
}

/**
 * The newest pre-release ahead of this build, if any — opt-in, from About. Null
 * when GitHub cannot be reached; `{ prerelease: null }` when there is none.
 */
export async function checkPrerelease(): Promise<PrereleaseStatus | null> {
  try {
    const res = await fetch("/api/updates/prerelease?fresh=1");
    return res.ok ? ((await res.json()) as PrereleaseStatus) : null;
  } catch {
    return null;
  }
}

/** Download and install the newest release — native app only. Throws to the badge. */
export async function installUpdate(tag?: string): Promise<InstallResult> {
  // JSON content type: the route's cross-site guard (lib/local-request.ts).
  const res = await fetch("/api/updates/install", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(tag ? { tag } : {}),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
  } & Partial<InstallResult>;
  if (!res.ok) throw new Error(body.error || `install failed (${res.status})`);
  return body as InstallResult;
}

/**
 * What the native background auto-updater has done. Null off native (404) or
 * when the sidecar cannot be reached — the notice just stays hidden.
 */
export async function getAutoUpdateState(): Promise<AutoUpdateState | null> {
  try {
    const res = await fetch("/api/updates/auto");
    if (!res.ok) return null;
    return (await res.json()) as AutoUpdateState;
  } catch {
    return null;
  }
}

/** What a restart would cut off, and whether one is already waiting for it to end. Null off native. */
export async function getRestartStatus(): Promise<RestartStatus | null> {
  try {
    const res = await fetch("/api/updates/restart", { cache: "no-store" });
    return res.ok ? ((await res.json()) as RestartStatus) : null;
  } catch {
    return null;
  }
}

/** Stop waiting for the work to end: the update applies the next time Nexus opens. */
export async function cancelRestart(): Promise<void> {
  await fetch("/api/updates/restart", { method: "DELETE", headers: { "content-type": "application/json" } }).catch(() => undefined);
}

/**
 * Quit and reopen the native app so an installed update takes effect. With
 * `whenIdle` the app waits for the running work to end first, then restarts.
 */
export async function restartApp(opts: { whenIdle?: boolean } = {}): Promise<void> {
  const res = await fetch("/api/updates/restart", {
    method: "POST",
    // The JSON content type is the route's cross-site guard — keep it.
    headers: { "content-type": "application/json" },
    body: JSON.stringify(opts.whenIdle ? { whenIdle: true } : {}),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `restart failed (${res.status})`);
  }
}

/**
 * Open a URL in the system browser. In the native app the Tauri webview does
 * nothing with target="_blank", so the sidecar hands the URL to the OS; in a
 * browser the endpoint 404s and window.open does the job.
 */
export async function openExternal(url: string): Promise<void> {
  try {
    const res = await fetch("/api/open-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (res.ok) return;
  } catch {
    // fall through to window.open
  }
  window.open(url, "_blank", "noreferrer");
}

/**
 * Can the Preview panel frame this public page? `null` when nobody could tell
 * (the site did not answer, or this is not the machine Nexus runs on).
 */
export async function pageFrameable(url: string): Promise<boolean | null> {
  try {
    const res = await fetch("/api/preview/frameable", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (!res.ok) return null;
    return ((await res.json()) as { frameable: boolean | null }).frameable;
  } catch {
    return null;
  }
}
