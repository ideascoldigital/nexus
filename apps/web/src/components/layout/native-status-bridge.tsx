"use client";

// In the desktop app, feeds the shell what it draws outside the window: the
// menu bar / tray item and the Dock badge (apps/native `set_status`). Renders
// nothing; in a browser it does nothing at all.

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { showSystemNotification } from "@/services/bot-notifications";

type Shell = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

const EVERY_MS = 5000;

export function NativeStatusBridge() {
  const router = useRouter();
  // The menu bar popover asks the main window to open a page (a conversation).
  useEffect(() => {
    const go = (e: Event) => {
      const path = (e as CustomEvent<string>).detail;
      if (typeof path === "string" && path.startsWith("/") && !path.startsWith("//")) router.push(path);
    };
    window.addEventListener("nexus:navigate", go);
    return () => window.removeEventListener("nexus:navigate", go);
  }, [router]);

  useEffect(() => {
    const shell = (window as unknown as { __TAURI_INTERNALS__?: Shell }).__TAURI_INTERNALS__;
    if (!shell) return;
    let stopped = false;
    const told = new Set<string>();
    const tick = async () => {
      // A hidden window need not keep the menu fresh, but the menu bar is
      // exactly what you read while another app is in front: keep going.
      try {
        const res = await fetch("/api/status-summary", { cache: "no-store" });
        if (!res.ok || stopped) return;
        const summary = (await res.json()) as { alerts?: { key: string; title: string; body: string }[] };
        await shell.invoke("set_status", { summary });
        // Each alert once per run of the app: the key names what it is about.
        for (const a of summary.alerts ?? []) {
          if (told.has(a.key)) continue;
          told.add(a.key);
          void showSystemNotification(a.title, a.body);
        }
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
