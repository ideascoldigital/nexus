/**
 * One call at a time per key: while one is in flight, callers with the same key
 * get its promise instead of starting their own. For check-then-create work
 * that must not run twice at once, like opening a bot's computer — two
 * approvals landing together each found "no computer yet" and made one, and
 * the second Chromium could not open the profile the first one held.
 */
export function singleFlight<T>(inFlight: Map<string, Promise<T>>, key: string, work: () => Promise<T>): Promise<T> {
  const pending = inFlight.get(key);
  if (pending) return pending;
  const p = work().finally(() => {
    if (inFlight.get(key) === p) inFlight.delete(key);
  });
  inFlight.set(key, p);
  return p;
}
