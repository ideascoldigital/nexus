import { NextRequest, NextResponse } from "next/server";

import { setPresence } from "@/lib/chat-presence";

export const dynamic = "force-dynamic";

/**
 * A window says which chat it shows while it is visible and focused:
 * `{ viewer, botId }`, `botId: null` once it is not. A run that ends in a chat
 * being looked at rings no phone and sends no WhatsApp (services/run-announce).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { viewer?: unknown; botId?: unknown } | null;
  if (!body || typeof body.viewer !== "string" || !body.viewer || body.viewer.length > 100) {
    return NextResponse.json({ error: "viewer is required" }, { status: 400 });
  }
  const botId = typeof body.botId === "string" && body.botId.length <= 100 ? body.botId : null;
  setPresence(body.viewer, botId);
  return NextResponse.json({ ok: true });
}
