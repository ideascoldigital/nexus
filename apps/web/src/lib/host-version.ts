// What a Nexus host is running, asked of the host itself (spec 19).
//
// The install that created a host can update it, but only the host knows which
// build it serves now — a self-update or a channel switch from its own
// dashboard leaves this side's records behind. Its own /api/updates answers
// both halves: the build, and whether a newer release is out.

import type { UpdateStatus } from "@/app/api/updates/route";

export type HostVersion =
  | { reachable: false }
  | {
      reachable: true;
      current: string;
      /** Newest published release, when the host could ask GitHub. */
      latest: string | null;
      /** A newer release exists that this build is not already. */
      behind: boolean;
    };

export async function fetchHostVersion(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<HostVersion> {
  const get = async <T>(path: string): Promise<T | null> => {
    try {
      const res = await fetchImpl(`${baseUrl}${path}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      return res.ok ? ((await res.json()) as T) : null;
    } catch {
      return null;
    }
  };
  const status = await get<UpdateStatus>("/api/updates");
  if (status?.current) {
    return {
      reachable: true,
      current: status.current,
      latest: status.latest ?? null,
      // An edge build made just before the tag carries the older describe
      // (UpdateStatus.sameCommit): not behind, whatever the numbers say.
      behind: Boolean(status.newer && !status.sameCommit),
    };
  }
  // GitHub unreachable from the host: still say what it runs.
  const version = await get<{ version?: string }>("/api/version");
  return version?.version
    ? { reachable: true, current: version.version, latest: null, behind: false }
    : { reachable: false };
}
