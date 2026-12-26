import type { BotNotification } from "@/lib/bot-notifications";

export type { BotNotification };

export async function getBotNotifications(): Promise<BotNotification[]> {
  const res = await fetch("/api/bots/notifications", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load the notifications");
  return ((await res.json()) as { notifications: BotNotification[] }).notifications;
}

const SEEN_KEY = "nexux:bot-notifications-seen";
const SYSTEM_KEY = "nexux:bot-notifications-system";

/** When the panel was last opened (ISO), or null. One user per install, so the browser keeps it. */
export function lastSeen(): string | null {
  try {
    return window.localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

export function markSeen(at = new Date()): void {
  try {
    window.localStorage.setItem(SEEN_KEY, at.toISOString());
  } catch {
    // Storage disabled: everything stays unread, which is the safe side.
  }
}

/** System notifications are on unless the user turned them off. */
export function systemNotificationsOn(): boolean {
  try {
    return window.localStorage.getItem(SYSTEM_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setSystemNotificationsOn(on: boolean): void {
  try {
    window.localStorage.setItem(SYSTEM_KEY, on ? "1" : "0");
  } catch {
    // Not remembered; the toggle still applies to this page.
  }
}

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function nativeInvoke(): Invoke | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__?.invoke ?? null;
}

/**
 * Ask for permission to notify, where there is anything to ask: the browser
 * wants it from a click. In the desktop app the system asks on its own the
 * first time (macOS), or needs nothing (Windows).
 */
export async function askNotificationPermission(): Promise<boolean> {
  if (nativeInvoke()) return true;
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  return (await Notification.requestPermission()) === "granted";
}

/**
 * A system notification: Notification Center on macOS, the Action Center on
 * Windows (the Tauri plugin), or the browser's own. Never throws. `path` is the
 * page of the app a click on it should open (a conversation), where the shell
 * can tell it was clicked (macOS).
 */
export async function showSystemNotification(title: string, body: string, path?: string): Promise<void> {
  const invoke = nativeInvoke();
  try {
    if (invoke) {
      // With a page to open, the shell shows one that brings Nexus to that page
      // when clicked. A shell from before that command answers with an error,
      // and the plain notification below still shows.
      if (path) {
        try {
          await invoke("notify_open", { title, body, path });
          return;
        } catch {
          /* an older shell: the plain one */
        }
      }
      await invoke("plugin:notification|notify", { options: { title, body } });
      return;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification(title, { body, tag: title });
    }
  } catch (err) {
    console.warn("[notifications] not shown:", err instanceof Error ? err.message : err);
  }
}
