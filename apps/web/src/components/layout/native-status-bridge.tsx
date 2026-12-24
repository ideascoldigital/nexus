"use client";

// In the desktop app, feeds the shell what it draws outside the window: the
// menu bar / tray item and the Dock badge (apps/native `set_status`). Renders
// nothing; in a browser it does nothing at all.

import { useEffect } from "react";

type Shell = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

const EVERY_MS = 5000;

export function NativeStatusBridge() {
  useEffect(() => {
    const shell = (window as unknown as { __TAURI_INTERNALS__?: Shell }).__TAURI_INTERNALS__;
    if (!shell) return;
    let stopped = false;
    const tick = async () => {
      // A hidden window need not keep the menu fresh, but the menu bar is
      // exactly what you read while another app is in front: keep going.
      try {
        const res = await fetch("/api/status-summary", { cache: "no-store" });
        if (!res.ok || stopped) return;
        await shell.invoke("set_status", { summary: await res.json() });
      } catch {
        // The server restarting or the shell without the command (an older
        // build): the next tick tries again.
      }
    };
    void tick();
    const id = window.setInterval(tick, EVERY_MS);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, []);
  return null;
}
