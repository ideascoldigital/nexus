// The Preview panel shows a page in a frame, and a frame only shows what
// lets itself be framed: a dev server does, most of the public web (GitHub,
// Google, a bank) does not, and the browser says nothing when it refuses —
// the panel just stays blank. These are the rules that tell the two apart, so
// the panel can say so and offer the system browser instead.
//
// Pure and client-safe.

/** A host on this machine or this network: where dev servers live, served over plain http. */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h.includes(".") || h.includes(":")) return true; // "localhost", "omarchy", an IPv6 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  return /\.(local|localhost|test|internal|lan|home\.arpa)$/.test(h);
}

/**
 * What was typed, as a URL. A bare port or a local host is a dev server, over
 * http. Anything else is a site, over https: `github.com` typed bare went to
 * http://, which a page served over https cannot even frame.
 */
export function previewAddress(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^\d{2,5}$/.test(v)) return `http://localhost:${v}`;
  if (/^:\d{2,5}(\/.*)?$/.test(v)) return `http://localhost${v}`;
  if (/^https?:\/\//i.test(v)) return v;
  const authority = v.split(/[/?#]/)[0];
  const port = /:\d+$/.test(authority);
  const host = authority.replace(/:\d+$/, "");
  return `${port || isLocalHost(host) ? "http" : "https"}://${v}`;
}

/** Worth asking the server about: a parseable http(s) address that is not a local one. */
export function isPublicAddress(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === "https:" || u.protocol === "http:") && !isLocalHost(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Do a page's response headers keep it out of the panel? Nexus is never the
 * page's own origin, so any X-Frame-Options does, and so does a
 * `frame-ancestors` that names neither everyone nor this machine.
 */
export function refusesFraming(headers: { get(name: string): string | null }): boolean {
  if (headers.get("x-frame-options")?.trim()) return true;
  const csp = headers.get("content-security-policy") ?? "";
  for (const directive of csp.split(";")) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name?.toLowerCase() !== "frame-ancestors") continue;
    return !sources.some((s) => s === "*" || s === "http:" || /^https?:\/\/(localhost|127\.0\.0\.1)(:|$)/i.test(s));
  }
  return false;
}

/** The same server on this machine: localhost and 127.0.0.1 alike, same port. Pure. */
export function sameLocalAddress(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    const local = (h: string) => (h === "localhost" || h === "127.0.0.1" || h === "[::1]" ? "loopback" : h);
    return local(x.hostname) === local(y.hostname) && (x.port || "80") === (y.port || "80");
  } catch {
    return false;
  }
}
