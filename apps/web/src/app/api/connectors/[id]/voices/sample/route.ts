import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { AGENT_LANGUAGES, CALLS_CONNECTOR_ID } from "@/lib/elevenlabs-calls";
import { localRequestRejection } from "@/lib/local-request";
import { voiceSample } from "@/services/run-calls";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  voiceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  language: z.string().refine((l) => AGENT_LANGUAGES.some((x) => x.value === l)).default("es"),
  apiKey: z.string().max(400).optional(),
});

/** Calls (ElevenLabs): hear a voice say a line in the chosen language before picking it. */
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (id !== CALLS_CONNECTOR_ID) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "voiceId and a known language are required" }, { status: 400 });
  try {
    const audio = await voiceSample(parsed.data.voiceId, parsed.data.language, parsed.data.apiKey);
    return new NextResponse(new Uint8Array(audio), { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
