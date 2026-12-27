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

// Each Preview tab is an *instance* with windows of its own (D-156): it shows,
// hides, reloads and closes by its id, so two tabs never share a page.

/** Open it, send it somewhere else, or move it: whichever of the three changed. */
export const showNativePreview = (url: string, rect: PanelRect, profile = "", instance = "") =>
  call("preview_show", { url, ...rect, profile, instance });
/** Off the screen, its page still loaded: one instance's, or every one's. */
export const hideNativePreview = (instance?: string) =>
  call("preview_hide", instance === undefined ? {} : { instance }).catch(() => undefined);
/** Its tab was closed: its windows go too. */
export const closeNativePreview = (instance: string) => call("preview_hide", { instance, close: true }).catch(() => undefined);
/** One instance's page again, or (none named) the one shown last. */
export const reloadNativePreview = (instance?: string) =>
  call("preview_reload", instance === undefined ? {} : { instance }).catch(() => undefined);

type Navigated = (url: string) => void;
const navigatedListeners = new Map<string, Navigated>();
let lastNavigated: Navigated | null = null;

/** The shell says where the visitor of an instance navigated, so its address bar can follow. */
export function onNativePreviewNavigated(instance: string, listener: Navigated): () => void {
  const w = window as unknown as { __nexuxPreviewAt?: (url: string, instance?: string) => void };
  navigatedListeners.set(instance, listener);
  lastNavigated = listener;
  // An older shell names no instance: the tab that listened last takes it.
  w.__nexuxPreviewAt = (url, from) => (from === undefined ? lastNavigated : navigatedListeners.get(from))?.(url);
  return () => {
    if (navigatedListeners.get(instance) === listener) navigatedListeners.delete(instance);
    if (lastNavigated === listener) lastNavigated = [...navigatedListeners.values()].at(-1) ?? null;
  };
}

// Remote control (D-142). A script runs in the previewed page and its answer
// comes back through the shell, under the id it was sent with.
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
const pending = new Map<string, Pending>();

function listenForResults() {
  const w = window as unknown as { __nexuxPreviewResult?: (id: string, json: string) => void };
  w.__nexuxPreviewResult = (id, json) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    try {
      const r = JSON.parse(json) as { ok: boolean; value?: unknown; error?: string };
      if (r.ok) p.resolve(r.value);
      else p.reject(new Error(r.error ?? "the script failed"));
    } catch {
      p.reject(new Error("the page answered with something unreadable"));
    }
  };
}

/** Run a JavaScript expression (it may return a promise) in the previewed page; resolves with its JSON value. */
export function evalNativePreview(script: string, timeoutMs = 15_000): Promise<unknown> {
  listenForResults();
  const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("the page did not answer in time (it may be loading, or it blocks scripts)"));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    call("preview_eval", { id, script }).catch((err: unknown) => {
      pending.delete(id);
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}
