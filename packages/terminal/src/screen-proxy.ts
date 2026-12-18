// A bot's screen for a browser on another machine (spec 31).
//
// noVNC is published on this server's loopback (or forwarded to it), so a
// dashboard opened from elsewhere — a Nexus host reached over Tailscale — cannot
// load it: 127.0.0.1 is the viewer's own machine. This server is already the
// one the browser reaches next to the app, so it relays `/screen/<session>/…`,
// the page and its websocket, to the port that session's screen is on.
//
// The port never comes from the browser: the session id is looked up by the
// web app, which answers only for a computer that is up.

import http from "http";
import net from "net";
import type { Duplex } from "stream";

/** The session's screen port on this machine, or null when it has none. */
export type ScreenPortResolver = (sessionId: string) => Promise<number | null>;

export const SCREEN_PREFIX = "/screen/";

/** The embedded page; its websocket URL is fixed in images already built. */
const SCREEN_PAGE = "nexux-screen.html";
const FIXED_WS_URL = `"ws://" + location.host + "/websockify"`;

/**
 * `/screen/<session>/<rest>` → its parts. Session ids are cuids; the rest is a
 * noVNC file path, with no way out of its folder.
 */
export function parseScreenPath(pathname: string): { sessionId: string; rest: string } | null {
  const m = pathname.match(/^\/screen\/([a-z0-9]{1,64})\/([A-Za-z0-9._/-]*)$/);
  if (!m) return null;
  if (m[2].split("/").some((seg) => seg === "..")) return null;
  return { sessionId: m[1], rest: m[2] };
}

/**
 * The embedded page, made to open its websocket under the same prefix (and
 * over wss when the page came over https).
 */
export function rewriteScreenPage(html: string, sessionId: string): string {
  return html.replace(
    FIXED_WS_URL,
    `(location.protocol === "https:" ? "wss://" : "ws://") + location.host + "${SCREEN_PREFIX}${sessionId}/websockify"`,
  );
}

/** Relay a GET for a noVNC file to the session's screen. */
export function proxyScreenRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  target: { port: number; sessionId: string; rest: string; search: string },
): void {
  const method = req.method?.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405);
    res.end();
    return;
  }
  const isPage = target.rest === SCREEN_PAGE;
  const headers: http.OutgoingHttpHeaders = { host: `127.0.0.1:${target.port}` };
  for (const name of ["accept", "accept-language", "if-none-match", "if-modified-since"]) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  // The page is rewritten, so it has to come back as plain text.
  if (!isPage && req.headers["accept-encoding"]) headers["accept-encoding"] = req.headers["accept-encoding"];

  const upstream = http.request(
    { host: "127.0.0.1", port: target.port, method, path: `/${target.rest}${target.search}`, headers },
    (up) => {
      if (!isPage || up.statusCode !== 200) {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
        return;
      }
      const chunks: Buffer[] = [];
      up.on("data", (c: Buffer) => chunks.push(c));
      up.on("end", () => {
        const body = Buffer.from(rewriteScreenPage(Buffer.concat(chunks).toString("utf8"), target.sessionId));
        const out = { ...up.headers, "content-length": String(body.length), "cache-control": "no-store" };
        delete out["transfer-encoding"];
        delete out.etag;
        delete out["last-modified"];
        res.writeHead(200, out);
        res.end(method === "HEAD" ? undefined : body);
      });
      up.on("error", () => res.destroy());
    },
  );
  upstream.on("error", () => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502);
    res.end();
  });
  upstream.end();
}

/**
 * Relay a websocket upgrade byte for byte: the handshake goes on as it came,
 * pointed at the session's screen, and the two sockets are joined.
 */
export function pipeScreenUpgrade(
  req: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
  target: { port: number; rest: string; search: string },
): void {
  const upstream = net.connect(target.port, "127.0.0.1");
  const fail = () => {
    socket.destroy();
    upstream.destroy();
  };
  let connected = false;
  upstream.once("connect", () => {
    connected = true;
    const lines = [`GET /${target.rest}${target.search} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i];
      lines.push(`${name}: ${name.toLowerCase() === "host" ? `127.0.0.1:${target.port}` : req.rawHeaders[i + 1]}`);
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => {
    if (!connected) {
      socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
      return;
    }
    fail();
  });
  socket.on("error", fail);
  upstream.on("close", () => socket.destroy());
  socket.on("close", () => upstream.destroy());
}
