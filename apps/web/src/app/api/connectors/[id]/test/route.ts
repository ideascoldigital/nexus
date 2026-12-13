import { NextRequest, NextResponse } from "next/server";

import { CALLS_CONNECTOR_ID } from "@/lib/elevenlabs-calls";
import { localRequestRejection } from "@/lib/local-request";
import { testCall } from "@/services/run-calls";
import { testMessage, WHATSAPP_CONNECTOR_ID } from "@/services/whatsapp-notify";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** "Test call" (ElevenLabs) and "Send test message" (WhatsApp) in Settings → Channels. */
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (id !== CALLS_CONNECTOR_ID && id !== WHATSAPP_CONNECTOR_ID) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // It rings a phone or sends a message, and costs money: only from Nexus's own page.
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const out = id === CALLS_CONNECTOR_ID ? await testCall() : await testMessage();
  return out.ok ? NextResponse.json(out) : NextResponse.json({ error: out.error }, { status: 502 });
}
