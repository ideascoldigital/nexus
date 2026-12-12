import { NextRequest, NextResponse } from "next/server";

import { CALLS_CONNECTOR_ID } from "@/lib/elevenlabs-calls";
import { localRequestRejection } from "@/lib/local-request";
import { testCall } from "@/services/run-calls";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** "Test call" in the Calls (ElevenLabs) settings: places a call now. */
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (id !== CALLS_CONNECTOR_ID) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // It costs money and rings a phone: only from Nexus's own page.
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const out = await testCall();
  return out.ok ? NextResponse.json(out) : NextResponse.json({ error: out.error }, { status: 502 });
}
