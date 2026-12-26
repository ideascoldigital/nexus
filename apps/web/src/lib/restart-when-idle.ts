// "Restart when they finish": the update is installed, work is going on, and
// the person would rather not cut it. The server waits for the work to end —
// twice in a row, so the gap between one queued message and the next does not
// count as idle — and then relaunches. Kept on globalThis: the route that asks
// and the timer that acts are bundled apart.

import { activeWork } from "@/lib/active-work";

const EVERY_MS = 5_000;
const KEY = Symbol.for("nexux.restartWhenIdle");
type State = { timer: ReturnType<typeof setInterval> | null; idleChecks: number };
const g = globalThis as unknown as Record<symbol, State | undefined>;
const state = (): State => (g[KEY] ??= { timer: null, idleChecks: 0 });

export const restartScheduled = () => state().timer !== null;

export function cancelRestartWhenIdle(): void {
  const s = state();
  if (s.timer) clearInterval(s.timer);
  s.timer = null;
  s.idleChecks = 0;
}

/** Relaunch once nothing is running. `restart` is the real relaunch; a test passes its own. */
export function restartWhenIdle(restart: () => void, check: () => Promise<{ total: number }> = activeWork): void {
  const s = state();
  if (s.timer) return;
  s.idleChecks = 0;
  s.timer = setInterval(() => {
    void check()
      .then(({ total }) => {
        s.idleChecks = total === 0 ? s.idleChecks + 1 : 0;
        if (s.idleChecks >= 2) {
          cancelRestartWhenIdle();
          restart();
        }
      })
      .catch(() => {
        s.idleChecks = 0;
      });
  }, EVERY_MS);
  s.timer.unref?.();
}
