// Is the user at the Mac, or away? Telegram notices go out only when they are
// away (the setting `telegram_notify`: "away" by default, "always", "never").
//
// A Nexus window left open in front says nothing — the user may have left it
// there and gone out. What counts is the keyboard and the mouse: macOS keeps
// how long since the last input (IOHIDSystem's HIDIdleTime), whatever app is in
// front, and whether the screen is locked. Away = the screen is locked, or no
// input for `telegram_away_minutes` (3 by default), or the user wrote in
// Telegram well after their last keystroke on the Mac (answering from the
// phone). Not on a Mac: only a focused Nexus window looking at a chat
// (lib/chat-presence) counts as being there.
//
// While the user is at the Mac, a notice that only informs (a run finished or
// failed) is dropped — Nexus already shows it. One that waits for them (a
// question, an approval) is held, and sent when they leave if it still waits:
// each held sender checks that again when it runs.

import { execFile } from "node:child_process";

import { findSetting } from "@/lib/workspace";

export type NotifyMode = "always" | "away" | "never";
export type NoticeKind = "info" | "needs";

export const DEFAULT_AWAY_MINUTES = 3;
/** A Telegram message this long after the last input on the Mac came from somewhere else. */
export const PHONE_GAP_MS = 30_000;
/** A held notice older than this is not worth sending any more. */
export const HOLD_MAX_MS = 12 * 60 * 60 * 1000;
const WATCH_MS = 30_000;
const SAMPLE_TTL_MS = 5_000;

export function parseMode(raw: string | null | undefined): NotifyMode {
  return raw === "always" || raw === "never" ? raw : "away";
}

export function parseAwayMinutes(raw: string | null | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 && n <= 120 ? Math.round(n) : DEFAULT_AWAY_MINUTES;
}

/** `ioreg -c IOHIDSystem` → milliseconds since the last keyboard/mouse input, or null. Pure. */
export function parseIdleMs(out: string): number | null {
  const m = out.match(/"HIDIdleTime"\s*=\s*(\d+)/);
  return m ? Math.floor(Number(m[1]) / 1_000_000) : null;
}

/** `ioreg -n Root -d1 -a` → is the screen locked (the key exists only while it is). Pure. */
export function parseLocked(out: string): boolean {
  return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
}

export type PresenceInput = {
  now: number;
  /** Null when this is not a Mac (or ioreg failed). */
  idleMs: number | null;
  locked: boolean;
  lastTelegramAt: number | null;
  awayAfterMs: number;
  /** A focused Nexus window is looking at a chat. */
  watching: boolean;
};

/** Pure. */
export function awayFrom(p: PresenceInput): boolean {
  if (p.locked) return true;
  if (p.idleMs === null) return !p.watching;
  if (p.idleMs >= p.awayAfterMs) return true;
  const lastInput = p.now - p.idleMs;
  return p.lastTelegramAt !== null && p.lastTelegramAt - lastInput >= PHONE_GAP_MS;
}

// --- The Mac's side -------------------------------------------------------

function run(cmd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 2_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout));
  });
}

type Sample = { at: number; idleMs: number | null; locked: boolean };

type State = {
  sample: Sample | null;
  lastTelegramAt: number | null;
  held: Map<string, { at: number; send: () => Promise<void> }>;
  watch: ReturnType<typeof setInterval> | null;
};
const KEY = Symbol.for("nexux.telegramPresence");
const g = globalThis as unknown as Record<symbol, State | undefined>;
const state = (): State => (g[KEY] ??= { sample: null, lastTelegramAt: null, held: new Map(), watch: null });

async function sample(now = Date.now()): Promise<Sample> {
  const s = state();
  if (s.sample && now - s.sample.at < SAMPLE_TTL_MS) return s.sample;
  let idleMs: number | null = null;
  let locked = false;
  if (process.platform === "darwin") {
    const [hid, root] = await Promise.all([run("/usr/sbin/ioreg", ["-c", "IOHIDSystem", "-d", "4"]), run("/usr/sbin/ioreg", ["-n", "Root", "-d1", "-a"])]);
    idleMs = hid ? parseIdleMs(hid) : null;
    locked = root ? parseLocked(root) : false;
  }
  s.sample = { at: now, idleMs, locked };
  return s.sample;
}

/** The user wrote or tapped in a linked Telegram chat. */
export function noteTelegramActivity(now = Date.now()): void {
  state().lastTelegramAt = now;
}

export async function isAway(workspaceId?: string | null): Promise<boolean> {
  const now = Date.now();
  const [s, minutes, watching] = await Promise.all([
    sample(now),
    findSetting("telegram_away_minutes", workspaceId),
    import("@/lib/chat-presence").then((m) => m.anyWatched(now)),
  ]);
  return awayFrom({ now, idleMs: s.idleMs, locked: s.locked, lastTelegramAt: state().lastTelegramAt, awayAfterMs: parseAwayMinutes(minutes) * 60_000, watching });
}

/** How this notice goes, by the setting and where the user is. Pure. */
export function decide(mode: NotifyMode, kind: NoticeKind, away: boolean): "send" | "hold" | "drop" {
  if (mode === "never") return "drop";
  if (mode === "always" || away) return "send";
  return kind === "needs" ? "hold" : "drop";
}

/**
 * Every proactive Telegram notice goes through here. `key` names it, so the same
 * one held twice is held once; `send` must check again, when it runs, that what
 * it says still holds (a held question may have been answered in Nexus).
 */
export async function telegramGate(kind: NoticeKind, key: string, send: () => Promise<void>, workspaceId?: string | null): Promise<void> {
  const mode = parseMode(await findSetting("telegram_notify", workspaceId));
  const how = decide(mode, kind, mode === "away" ? await isAway(workspaceId) : false);
  if (how === "send") return send();
  if (how === "hold") {
    state().held.set(key, { at: Date.now(), send });
    startPresenceWatch();
  }
}

/** Held notices, sent once the user is away. Runs only while something is held. */
export function startPresenceWatch(): void {
  const s = state();
  if (s.watch) return;
  s.watch = setInterval(() => void flushHeld(), WATCH_MS);
  s.watch.unref?.();
}

export async function flushHeld(now = Date.now()): Promise<number> {
  const s = state();
  for (const [k, v] of s.held) if (now - v.at > HOLD_MAX_MS) s.held.delete(k);
  if (s.held.size === 0) {
    if (s.watch) clearInterval(s.watch);
    s.watch = null;
    return 0;
  }
  if (!(await isAway())) return 0;
  const due = [...s.held.entries()].sort((a, b) => a[1].at - b[1].at);
  s.held.clear();
  for (const [, v] of due) await v.send().catch(() => undefined);
  return due.length;
}

/** For tests. */
export function _resetPresence(): void {
  const s = state();
  if (s.watch) clearInterval(s.watch);
  g[KEY] = undefined;
}
export const _held = () => state().held;
