"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Minus, Plus } from "lucide-react";

import { canZoom, installAppearanceBridge, zoomStore } from "@/lib/appearance";

export function useZoom(): number {
  return useSyncExternalStore(zoomStore.subscribe, zoomStore.get, () => 1);
}

const noop = () => () => {};
/** True inside the desktop app — the only place zoom is ours to set. */
export function useCanZoom(): boolean {
  return useSyncExternalStore(noop, canZoom, () => false);
}

/**
 * The page-wide wiring (the desktop menu's zoom hook, ⌘+ / ⌘− / ⌘0, the stored
 * zoom at launch, theme following the OS). In the root layout: the bots view
 * has no status bar, and without this there the shortcuts did nothing.
 */
export function AppearanceBridge() {
  useEffect(() => installAppearanceBridge(), []);
  return null;
}

/**
 * − 100% + in the status bar, inside the desktop app. Clicking the percentage
 * resets it.
 */
export function ZoomControl() {
  const zoom = useZoom();
  const native = useCanZoom();

  // In a browser, its own ⌘+ / ⌘− is the zoom; a second one here would fight it.
  if (!native) return null;

  return (
    <span className="flex items-center font-mono" aria-label="Zoom">
      <button
        type="button"
        className="tap-target rounded-sm px-0.5 hover:bg-accent hover:text-foreground"
        onClick={() => zoomStore.step("out")}
        title="Zoom out (⌘−)"
        aria-label="Zoom out"
      >
        <Minus className="size-3" />
      </button>
      <button
        type="button"
        className="tap-target min-w-[2.75rem] rounded-sm px-1 text-center hover:bg-accent hover:text-foreground"
        onClick={() => zoomStore.step("reset")}
        title="Reset zoom (⌘0)"
      >
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        className="tap-target rounded-sm px-0.5 hover:bg-accent hover:text-foreground"
        onClick={() => zoomStore.step("in")}
        title="Zoom in (⌘+)"
        aria-label="Zoom in"
      >
        <Plus className="size-3" />
      </button>
    </span>
  );
}
