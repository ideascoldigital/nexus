import { isIP } from "node:net";

import { hostnameOf } from "./local-request";

/**
 * The guard in front of every `/api` route (proxy.ts).
 *
 * The dashboard has no login (SECURITY.md): reaching the port is the
 * permission. A browser breaks that assumption, because a page from anywhere
 * can send requests to a port on this machine. Two checks restore it:
 *
 *  - Host. DNS rebinding points an attacker's name at 127.0.0.1 and makes
 *    their page same-origin with this server, so it could read every answer.
 *    It cannot make the browser send a Host it does not own: only loopback, an
 *    IP address (a name is what gets rebound), the host of NEXUX_WEB_ORIGIN
 *    and the names in NEXUX_ALLOWED_HOSTS are served.
 *  - Site. A request a browser sends on behalf of another site is refused:
 *    every write, and every read that is not the user navigating (an <img>,
 *    a fetch, a script tag).
 *
 * A request without Origin or Sec-Fetch-Site comes from no browser — curl, a
 * bot's tool, another Nexus — and is not this guard's to stop.
 */

const LOOPBACK_NAMES = new Set(["localhost"]);

/** Reached by name from outside this machine, and guarded by their own token. */
const BOT_TOOL_ROUTE = /^\/api\/bots\/[^/]+\/(vault|vault\/fill|gmail|calendar|drive|sheets|call)\/?$/;

/** Bearer-token API, and the two probes other machines poll. */
const OPEN_ROUTES = new Set(["/api/mcp", "/api/health", "/api/version"]);

export interface GuardEnv {
  NEXUX_WEB_ORIGIN?: string;
  NEXUX_ALLOWED_HOSTS?: string;
}

function configuredOrigin(env: GuardEnv): URL | null {
  try {
    return env.NEXUX_WEB_ORIGIN?.trim() ? new URL(env.NEXUX_WEB_ORIGIN.trim()) : null;
  } catch {
    return null;
  }
}

export function hostAllowed(host: string, env: GuardEnv): boolean {
  const name = hostnameOf(host).toLowerCase();
  if (LOOPBACK_NAMES.has(name)) return true;
  if (isIP(name.replace(/^\[|\]$/g, "")) !== 0) return true;
  if (configuredOrigin(env)?.hostname.toLowerCase() === name) return true;
  const extra = (env.NEXUX_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return extra.includes(name);
}

/** Why an `/api` request is refused, or null when it may proceed. Pure. */
export function apiRequestRejection(
  req: { method: string; pathname: string; headers: Headers },
  env: GuardEnv,
): string | null {
  const pathname = req.pathname.replace(/\/+$/, "") || "/";
  if (OPEN_ROUTES.has(pathname)) return null;

  const host = req.headers.get("host") ?? "";
  if (!BOT_TOOL_ROUTE.test(pathname) && !hostAllowed(host, env)) {
    return "this host name is not one Nexus is served on (set NEXUX_WEB_ORIGIN or NEXUX_ALLOWED_HOSTS)";
  }

  const method = req.method.toUpperCase();
  if (method === "OPTIONS") return null;
  const site = req.headers.get("sec-fetch-site");
  const foreign = site !== null && site !== "same-origin" && site !== "none";

  if (method === "GET" || method === "HEAD") {
    // A link or a redirect into the app (an OAuth callback) is the user's own
    // navigation; anything else another site loads is not.
    return foreign && req.headers.get("sec-fetch-mode") !== "navigate"
      ? "cross-site request refused"
      : null;
  }

  if (foreign) return "cross-site request refused";
  // Browsers that send no Sec-Fetch-Site (plain http on a tailnet address)
  // still send Origin on a write.
  const origin = req.headers.get("origin");
  if (origin === null) return null;
  let from: URL;
  try {
    from = new URL(origin);
  } catch {
    return "cross-site request refused";
  }
  if (from.host.toLowerCase() === host.toLowerCase()) return null;
  if (configuredOrigin(env)?.origin === from.origin) return null;
  return "cross-site request refused";
}
