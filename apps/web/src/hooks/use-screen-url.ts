import { useQuery } from "@tanstack/react-query";

import { useHydrated } from "@/hooks/use-hydrated";
import { isLoopbackHost, viewerScreenUrl } from "@/lib/screen-url";

/** A bot session's screen URL as this browser can load it (lib/screen-url.ts). */
export function useScreenUrl(url: string | null | undefined, sessionId: string | null | undefined): string | null {
  const hydrated = useHydrated();
  const remote = hydrated && !isLoopbackHost(window.location.hostname);
  const info = useQuery({
    queryKey: ["terminal-info"],
    queryFn: async () => {
      const res = await fetch("/api/terminal/info", { cache: "no-store" });
      if (!res.ok) throw new Error(`terminal info: ${res.status}`);
      return (await res.json()) as { port?: number };
    },
    enabled: remote && Boolean(url),
    staleTime: Infinity,
  });
  if (!url || !sessionId || !hydrated) return null;
  if (!remote) return url;
  const port = Number(info.data?.port);
  return viewerScreenUrl(url, sessionId, window.location, Number.isFinite(port) && port > 0 ? port : null);
}
