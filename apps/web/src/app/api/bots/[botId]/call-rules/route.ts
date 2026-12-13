import { NextRequest, NextResponse } from "next/server";

import { localRequestRejection } from "@/lib/local-request";
import { botCallSettings, saveBotCallRules } from "@/services/run-calls";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

/** A bot's calls, for its Settings: whether calls are set up, and its own rules. */
export async function GET(_req: NextRequest, { params }: Params) {
  const { botId } = await params;
  return NextResponse.json(await botCallSettings(botId));
}

export async function PUT(req: NextRequest, { params }: Params) {
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const { botId } = await params;
  const rules = await saveBotCallRules(botId, await req.json().catch(() => null));
  if (!rules) return NextResponse.json({ error: "Set up calls first, then choose default, custom or off." }, { status: 400 });
  return NextResponse.json(await botCallSettings(botId));
}
