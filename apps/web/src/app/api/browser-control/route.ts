/**
 * The integrated browser's remote control, page side (D-142). Nexus's own page
 * — inside the desktop app — polls here for the commands the chat queued
 * (`nexux_browser`) and posts back what the webview answered.
 *
 * POST only, JSON only, from this machine: the commands carry scripts that run
 * in a browser, so anything that could read the queue (a GET a website can
 * make) could also steal or starve it.
 */

import { NextResponse } from "next/server";

import { answerBrowserCommand, takeBrowserCommand } from "@/lib/browser-control";
import { localRequestRejection } from "@/lib/local-request";

export const dynamic = "force-dynamic";

type Body =
  | { type: "poll" }
  | { type: "result"; id: string; ok: boolean; value?: unknown; error?: string };

export async function POST(req: Request) {
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const body = (await req.json().catch(() => null)) as Body | null;
  if (body?.type === "poll") {
    const next = await takeBrowserCommand(undefined, req.signal);
    return NextResponse.json({ command: next });
  }
  if (body?.type === "result" && typeof body.id === "string") {
    const taken = answerBrowserCommand(body.id, {
      ok: body.ok === true,
      value: body.value,
      error: typeof body.error === "string" ? body.error : undefined,
    });
    return NextResponse.json({ ok: taken });
  }
  return NextResponse.json({ error: "unknown request" }, { status: 400 });
}
