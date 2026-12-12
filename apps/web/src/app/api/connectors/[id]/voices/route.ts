import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { AGENT_LANGUAGES, CALLS_CONNECTOR_ID } from "@/lib/elevenlabs-calls";
import { localRequestRejection } from "@/lib/local-request";
import { addLibraryVoice, listVoices } from "@/services/run-calls";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const id = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const schema = z.object({
  apiKey: z.string().max(400).optional(),
  language: z.string().refine((l) => AGENT_LANGUAGES.some((x) => x.value === l)).default("es"),
  /** Add this library voice to the account instead of listing. */
  add: z.object({ ownerId: id, voiceId: id, name: z.string().min(1).max(100) }).optional(),
});

/**
 * Calls (ElevenLabs), the settings' voice picker: the account's voices and the
 * public library's in the chosen language — or, with `add`, a library voice
 * added to the account so the agents can use it. The key just typed (not
 * saved yet) or the saved one; POST so it never rides in a URL.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { id: connector } = await params;
  if (connector !== CALLS_CONNECTOR_ID) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const { apiKey, language, add } = parsed.data;
  try {
    if (add) return NextResponse.json({ voiceId: await addLibraryVoice(add.ownerId, add.voiceId, add.name, apiKey) });
    return NextResponse.json(await listVoices(apiKey, language));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
