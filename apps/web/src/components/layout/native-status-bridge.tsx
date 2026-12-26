"use client";

// In the desktop app, feeds the shell what it draws outside the window: the
// menu bar / tray item and the Dock badge (apps/native `set_status`). Renders
// nothing; in a browser it does nothing at all.

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { OPEN_CHAT_EVENT } from "@/components/ui/chat-link";
import type { BotLink } from "@/lib/bot-handoffs";
import { navigationFor } from "@/lib/native-navigate";
import { showSystemNotification } from "@/services/bot-notifications";

type Shell = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

const EVERY_MS = 5000;

export function NativeStatusBridge() {
  const router = useRouter();
  // The menu bar popover asks the main window to open a page (a conversation).
  useEffect(() => {
    const go = (e: Event) => {
      const nav = navigationFor((e as CustomEvent<string>).detail, window.location.origin, window.location.pathname);
      if (nav.kind === "ignore") return;
      // On the bots screen the chat is shown in place, as a link in a message
      // does; the screen cancels the event when it did.
      if (nav.kind === "chat") {
        const ask = new CustomEvent<BotLink>(OPEN_CHAT_EVENT, { detail: nav.link, cancelable: true });
        if (!window.dispatchEvent(ask)) return;
      }
      router.push(nav.path);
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
