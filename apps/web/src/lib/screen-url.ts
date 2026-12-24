// Where the browser loads a bot's screen (spec 31).
//
// The session's URL points at this server's loopback, which is right only for a
// browser on the same machine. Any other viewer — a Nexus host opened over
// Tailscale — goes through the terminal server's `/screen/<session>/` relay
// (packages/terminal/src/screen-proxy.ts), on the host the page came from.

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK.has(hostname.toLowerCase());
}

export function viewerScreenUrl(
  url: string,
  sessionId: string,
  viewer: { protocol: string; hostname: string },
  terminalPort: number | null,
): string | null {
  if (isLoopbackHost(viewer.hostname)) return url;
  if (!terminalPort) return null;
  const local = new URL(url);
  const prefix = `screen/${sessionId}`;
  const out = new URL(`${viewer.protocol}//${viewer.hostname}:${terminalPort}/${prefix}${local.pathname}${local.search}`);
  // Full noVNC builds its websocket from `path`, from the root of the host.
  if (local.pathname === "/vnc.html") {
    out.searchParams.set("path", `${prefix}/websockify`);
    if (viewer.protocol === "https:") out.searchParams.set("encrypt", "1");
  }
  return out.toString();
}
