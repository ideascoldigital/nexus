import { randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Who may open a shell on the terminal server.
 *
 * A WebSocket is not covered by CORS: any page in any browser can open one to
 * a port on this machine and read what comes back. Two checks close that:
 *
 *  1. a token minted per process, which only `/api/terminal/info` hands out —
 *     a page on another origin cannot read that response;
 *  2. when a browser names its Origin, it must be the dashboard's: the same
 *     host the socket was opened on, or NEXUX_WEB_ORIGIN.
 */

const STORE = Symbol.for("nexux.terminal.token");
type TokenStore = { [STORE]?: string };

/**
 * The token of this process's terminal server. Kept on `globalThis` because
 * the server and the route that hands the token out can be bundled apart and
 * would not share a module variable.
 *
 * NEXUX_TERMINAL_TOKEN overrides it, for the standalone server (`dev:terminal`)
 * running next to an app that is a different process.
 */
export function terminalToken(): string {
  const fixed = process.env.NEXUX_TERMINAL_TOKEN?.trim();
  if (fixed) return fixed;
  const store = globalThis as TokenStore;
  store[STORE] ??= randomBytes(32).toString("base64url");
  return store[STORE];
}

function hostnameOf(host: string): string {
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1).toLowerCase();
  return host.split(":")[0].toLowerCase();
}

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface UpgradeRequest {
  origin?: string | null;
  host?: string | null;
  token?: string | null;
}

/** Why a shell upgrade is refused, or null when it may proceed. Pure. */
export function upgradeRejection(
  req: UpgradeRequest,
  expected: { token: string; webOrigin?: string | null },
): string | null {
  if (!req.token || !sameToken(req.token, expected.token)) return "missing or wrong terminal token";

  // No Origin means no browser: the token alone decides.
  if (!req.origin) return null;
  let origin: URL;
  try {
    origin = new URL(req.origin);
  } catch {
    return "unreadable origin";
  }
  const configured = expected.webOrigin?.trim().replace(/\/+$/, "");
  if (configured && origin.origin === configured) return null;
  // URL keeps the brackets of an IPv6 hostname, and so does hostnameOf.
  if (req.host && origin.hostname.toLowerCase() === hostnameOf(req.host)) return null;
  return "origin is not the dashboard";
}
