// Remote control of the integrated browser (D-142): the hand-off between the
// chat's `nexux_browser` tool (server side) and Nexus's page (which owns the
// webview). The tool queues a command; the page — polling, only inside the
// desktop app on macOS and Linux — takes it, drives the webview and answers.
//
// In memory, on one `globalThis` slot: Next may load this module once per route.

export type BrowserCommand =
  | { kind: "open"; url: string; profile?: string }
  | { kind: "script"; script: string }
  | { kind: "reload" }
  | { kind: "status" };

export type QueuedCommand = { id: string; command: BrowserCommand };
export type CommandResult = { ok: boolean; value?: unknown; error?: string };

type Waiting = { resolve: (r: CommandResult) => void; timer: ReturnType<typeof setTimeout> };
type Hub = {
  queue: QueuedCommand[];
  waiting: Map<string, Waiting>;
  wake: (() => void) | null;
  /** When a page last asked for work: the proof that a browser is attached. */
  lastPoll: number;
};

const SLOT = "__nexuxBrowserControl";
function hub(): Hub {
  const g = globalThis as unknown as Record<string, Hub | undefined>;
  return (g[SLOT] ??= { queue: [], waiting: new Map(), wake: null, lastPoll: 0 });
}

/** A page polls every ≤ this long (its long-poll), so silence for twice that means nobody is there. */
export const POLL_WINDOW_MS = 25_000;
const ATTACHED_MS = POLL_WINDOW_MS * 2;

export function browserAttached(now = Date.now()): boolean {
  return now - hub().lastPoll < ATTACHED_MS;
}

/** Queue a command and wait for the page's answer. Fails at once when no page is attached. */
export function runBrowserCommand(command: BrowserCommand, timeoutMs = 30_000): Promise<CommandResult> {
  const h = hub();
  if (!browserAttached()) {
    return Promise.resolve({
      ok: false,
      error:
        "No integrated browser is attached. It needs the Nexus desktop app on macOS or Linux, open and in the foreground — remote control runs through its Preview panel.",
    });
  }
  const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      h.waiting.delete(id);
      h.queue = h.queue.filter((q) => q.id !== id);
      resolve({ ok: false, error: "The integrated browser did not answer in time." });
    }, timeoutMs);
    h.waiting.set(id, { resolve, timer });
    h.queue.push({ id, command });
    h.wake?.();
  });
}

/** The page asks for work: the next command, or null after `windowMs` of nothing. */
export function takeBrowserCommand(windowMs = POLL_WINDOW_MS, signal?: AbortSignal): Promise<QueuedCommand | null> {
  const h = hub();
  h.lastPoll = Date.now();
  const next = h.queue.shift();
  if (next) return Promise.resolve(next);
  return new Promise((resolve) => {
    const done = (value: QueuedCommand | null) => {
      clearTimeout(timer);
      h.wake = null;
      signal?.removeEventListener("abort", onAbort);
      h.lastPoll = Date.now();
      resolve(value);
    };
    const onAbort = () => done(null);
    const timer = setTimeout(() => done(null), windowMs);
    // One page polls at a time; a newer poll takes over.
    h.wake?.();
    h.wake = () => {
      const q = h.queue.shift();
      if (q) done(q);
    };
    signal?.addEventListener("abort", onAbort);
  });
}

/** The page answers a command. False when nobody was waiting (it timed out). */
export function answerBrowserCommand(id: string, result: CommandResult): boolean {
  const h = hub();
  const w = h.waiting.get(id);
  if (!w) return false;
  h.waiting.delete(id);
  clearTimeout(w.timer);
  w.resolve(result);
  return true;
}
