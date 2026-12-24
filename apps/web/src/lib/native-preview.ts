// The Preview panel's own webview, in the desktop app (D-140). The panel is a
// frame, and a frame cannot show a site that forbids framing; the shell can,
// in a borderless window it lays exactly over the panel. The page owns where:
// it reports the panel's rectangle and takes the window away whenever
// something of its own is drawn over the panel, because a window is always on
// top of the page. See apps/native/src-tauri/src/preview.rs.

import { zoomStore } from "@/lib/appearance";

type Shell = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

function shell(): Shell | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { __TAURI_INTERNALS__?: Shell }).__TAURI_INTERNALS__ ?? null;
}

/** macOS in the desktop app: the only place the shell has this window so far. */
export function hasNativePreview(): boolean {
  return shell() !== null && /Mac/i.test(navigator.userAgent);
}

export type PanelRect = { x: number; y: number; width: number; height: number };

/**
 * A box of the page as the shell wants it: the window's own pixels, which are
 * the page's times its zoom. `null` for a box with nothing to show in it. Pure.
 */
export function panelRect(box: { left: number; top: number; width: number; height: number }, zoom: number): PanelRect | null {
  if (box.width < 1 || box.height < 1) return null;
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return {
    x: Math.round(box.left * z),
    y: Math.round(box.top * z),
    width: Math.round(box.width * z),
    height: Math.round(box.height * z),
  };
}

/**
 * Where the window goes right now, or `null` when it must not show: the panel
 * is hidden, or a menu, a dialog or a toast of the page lies over any part of
 * it. Asked at the centre and near each corner.
 */
export function visiblePanelRect(el: HTMLElement): PanelRect | null {
  if (document.visibilityState !== "visible") return null;
  const box = el.getBoundingClientRect();
  const rect = panelRect(box, zoomStore.get());
  if (!rect) return null;
  const inset = Math.min(6, box.width / 4, box.height / 4);
  const points: [number, number][] = [
    [box.left + box.width / 2, box.top + box.height / 2],
    [box.left + inset, box.top + inset],
    [box.right - inset, box.top + inset],
    [box.left + inset, box.bottom - inset],
    [box.right - inset, box.bottom - inset],
  ];
  for (const [x, y] of points) {
    const hit = document.elementFromPoint(x, y);
    if (!hit || !el.contains(hit)) return null;
  }
  return rect;
}

// One call at a time, in the order asked — across mounts too: a panel that
// leaves and comes back (or React mounting twice in development) must not
// have its goodbye land after the next hello.
let queue: Promise<unknown> = Promise.resolve();
function call(cmd: string, args?: Record<string, unknown>): Promise<unknown> {
  const run = () => {
    const s = shell();
    return s ? s.invoke(cmd, args) : Promise.reject(new Error("not in the desktop app"));
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** Open it, send it somewhere else, or move it: whichever of the three changed. */
export const showNativePreview = (url: string, rect: PanelRect) => call("preview_show", { url, ...rect });
export const hideNativePreview = () => call("preview_hide").catch(() => undefined);
export const reloadNativePreview = () => call("preview_reload").catch(() => undefined);

/** The shell says where the visitor navigated, so the address bar can follow. */
export function onNativePreviewNavigated(listener: (url: string) => void): () => void {
  const w = window as unknown as { __nexuxPreviewAt?: (url: string) => void };
  w.__nexuxPreviewAt = listener;
  return () => {
    if (w.__nexuxPreviewAt === listener) delete w.__nexuxPreviewAt;
  };
}
