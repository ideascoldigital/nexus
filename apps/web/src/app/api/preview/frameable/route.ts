/**
 * Can the Preview panel show this page? (spec 39)
 *
 * The panel is a frame, and a site that forbids framing (X-Frame-Options, CSP
 * `frame-ancestors`) leaves it blank without a word: the browser tells the
 * framing page nothing. Only its response headers say so, and a page cannot
 * read those across origins — so the server asks for them.
 *
 * It answers one boolean, for public addresses only: asked about a local one
 * it would be a way to probe this machine's network from a web page.
 *
 * Nothing here acts on the machine, so it is not held to this machine's own
 * requests: on a Nexus host the page is served on a tailnet address, and the
 * guard in front of every `/api` route (proxy.ts) is the one that applies.
 */

import { NextResponse } from "next/server";

import { isPublicAddress, refusesFraming } from "@/lib/preview-frame";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { url?: unknown };
  if (typeof body.url !== "string" || !isPublicAddress(body.url)) {
    return NextResponse.json({ error: "url must be a public http(s) address" }, { status: 400 });
  }
  try {
    const res = await fetch(body.url, {
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
      headers: { accept: "text/html,*/*;q=0.8" },
    });
    void res.body?.cancel().catch(() => undefined);
    return NextResponse.json({ frameable: !refusesFraming(res.headers) });
  } catch {
    // Unreachable from here says nothing about the viewer's browser: let the frame try.
    return NextResponse.json({ frameable: null });
  }
}
