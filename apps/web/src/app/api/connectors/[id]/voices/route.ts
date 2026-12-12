import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { CALLS_CONNECTOR_ID } from "@/lib/elevenlabs-calls";
import { localRequestRejection } from "@/lib/local-request";
import { listVoices } from "@/services/run-calls";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Calls (ElevenLabs): the account's voices for the settings' picker, with the
 * key just typed (not saved yet) or the saved one. POST so the key never
 * rides in a URL.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (id !== CALLS_CONNECTOR_ID) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const body = z.object({ apiKey: z.string().max(400).optional() }).safeParse(await req.json().catch(() => ({})));
  try {
    return NextResponse.json({ voices: await listVoices(body.success ? body.data.apiKey : undefined) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
