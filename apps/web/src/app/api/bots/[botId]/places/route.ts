import { prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { PLACE_KINDS } from "@/lib/conversation-places";
import { availablePlaces, PlaceRefused, projectDefaultPlace, setProjectDefaultPlace } from "@/services/conversation-places";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

const projectOf = async (botId: string) =>
  (await prisma.bot.findUnique({ where: { id: botId }, select: { kind: true, projectId: true } }))?.projectId ?? null;

/** Where this project chat's conversations can work (spec 44), and where new ones do. */
export async function GET(_req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const projectId = await projectOf(botId);
  if (!projectId) return NextResponse.json({ error: "Not a project's chat" }, { status: 404 });
  const [{ options }, fallback] = await Promise.all([availablePlaces(), projectDefaultPlace(projectId)]);
  return NextResponse.json({ options, default: fallback });
}

const patchSchema = z.object({ default: z.object({ kind: z.enum(PLACE_KINDS), endpointId: z.string().nullish() }) });

/** Change where new conversations work. The ones that exist stay where they are. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const projectId = await projectOf(botId);
  if (!projectId) return NextResponse.json({ error: "Not a project's chat" }, { status: 404 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const d = parsed.data.default;
  try {
    await setProjectDefaultPlace(projectId, { kind: d.kind, endpointId: d.kind === "sandbox" ? (d.endpointId ?? null) : null });
  } catch (err) {
    if (err instanceof PlaceRefused) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  return NextResponse.json({ ok: true });
}
