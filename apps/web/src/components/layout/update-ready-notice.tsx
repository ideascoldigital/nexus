"use client";

// The native app's update notice, mounted in the root layout so it shows on
// every surface (the bots app has no statusbar). It follows the background
// auto-updater (lib/auto-update.ts):
//   downloading → "Downloading Nexus v0.5.1…"
//   installed   → "Nexus v0.5.1 is installed — Restart"
//   error       → "Nexus v0.5.1 is available — Install" (one click retries)
// It only ever appears in the native app: /api/updates/auto answers 404
// everywhere else.

import { useCallback, useEffect, useState } from "react";

import { Download, Loader2, RotateCw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/provider";
import {
  cancelRestart,
  getAutoUpdateState,
  getRestartStatus,
  installUpdate,
  restartApp,
  type AutoUpdateState,
} from "@/services/updates";
import type { RestartStatus } from "@/app/api/updates/restart/route";
import { noticeFor } from "@/lib/update-notice";

const POLL_MS = 5 * 60 * 1000;
/** While a download runs, look more often so "installed" shows as soon as it is. */
const POLL_BUSY_MS = 5 * 1000;

export function UpdateReadyNotice() {
  const [state, setState] = useState<AutoUpdateState | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = useT("layout");
  // What a restart would cut off, once the update is waiting for one.
  const [work, setWork] = useState<RestartStatus | null>(null);
  const waitingForRestart = state?.phase === "installed" && Boolean(state.canRestart);
  useEffect(() => {
    if (!waitingForRestart) return;
    let stopped = false;
    const look = () => void getRestartStatus().then((s) => !stopped && setWork(s));
    look();
    const id = window.setInterval(look, 5000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [waitingForRestart]);

  const load = useCallback(
    () =>
      getAutoUpdateState().then((s) => {
        // null = not native (404) or unreachable — nothing to show.
        if (s) setState(s);
        return s;
      }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    let native = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () =>
      void load().then((s) => {
        if (cancelled || !s) return;
        native = true;
        timer = setTimeout(tick, s.phase === "downloading" || s.phase === "checking" ? POLL_BUSY_MS : POLL_MS);
      });
    tick();
    // Coming back to the window is when a notice is most likely to be read.
    const onFocus = () => {
      if (native) void load();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const kind = noticeFor(state);
  const key = `${kind}:${state?.tag}`;
  if (!kind || !state || dismissed === key) return null;

  const restart = async (opts: { whenIdle?: boolean } = {}) => {
    setError(null);
    setBusy(true);
    try {
      await restartApp(opts);
      if (opts.whenIdle) {
        // Waiting on the server: this window stays as it is until it restarts.
        setBusy(false);
        void getRestartStatus().then(setWork);
        return;
      }
      // The app quits in about a second; leave the spinner up until it does.
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const install = async () => {
    setError(null);
    setBusy(true);
    setState({ ...state, phase: "downloading" });
    try {
      await installUpdate();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      void load();
    }
  };

  const title =
    kind === "downloading"
      ? t("updateDownloading", { tag: state.tag ?? "" })
      : kind === "installed"
        ? t("updateInstalled", { tag: state.tag ?? "" })
        : t("updateAvailable", { tag: state.tag ?? "" });
  const detail =
    kind === "downloading"
      ? t("updateDownloadingDetail")
      : kind === "installed"
        ? state.canRestart
          ? t("updateRestartDetail")
          : t("updateReopenDetail")
        : t("updateFailedDetail");

  return (
    <div
      role="status"
      className="fixed bottom-10 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-lg"
    >
      <div className="flex items-start gap-2">
        {kind === "downloading" && <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />}
        <div className="flex-1">
          <p className="font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{detail}</p>
          {kind === "installed" && state.canRestart && work && work.total > 0 && (
            <p className="mt-1 text-xs text-amber-500">
              {work.scheduled ? t("updateWaitingIdle", { n: work.total }) : t("updateWorking", { n: work.total, names: work.names.join(", ") })}
            </p>
          )}
          {kind === "failed" && state.message && !error && (
            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground" title={state.message}>
              {state.message}
            </p>
          )}
          {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
        </div>
        <button
          type="button"
          onClick={() => setDismissed(key)}
          className="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label={t("dismiss")}
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {kind === "installed" && state.canRestart && (
        <div className="flex flex-wrap justify-end gap-2">
          {work?.scheduled ? (
            <Button size="sm" variant="ghost" onClick={() => void cancelRestart().then(() => getRestartStatus().then(setWork))}>
              {t("updateCancelWait")}
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setDismissed(key)}>
              {t("updateLater")}
            </Button>
          )}
          {work && work.total > 0 && !work.scheduled && (
            <Button size="sm" variant="outline" onClick={() => void restart({ whenIdle: true })} disabled={busy}>
              {t("updateRestartIdle")}
            </Button>
          )}
          <Button size="sm" onClick={() => void restart()} disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RotateCw className="size-3.5" aria-hidden />}
            {work && work.total > 0 ? t("updateRestartNow") : t("updateRestart")}
          </Button>
        </div>
      )}
      {kind === "failed" && (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setDismissed(key)}>
            {t("updateLater")}
          </Button>
          <Button size="sm" onClick={install} disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
            {t("updateInstall")}
          </Button>
        </div>
      )}
    </div>
  );
}
