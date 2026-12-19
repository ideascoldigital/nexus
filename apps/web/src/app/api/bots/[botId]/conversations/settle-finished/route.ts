import { NextRequest, NextResponse } from "next/server";

import { hasConversations, settleFinished } from "@/services/bot-conversations";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

/** ✓✓ on the project: every finished conversation is marked done. */
export async function POST(_req: NextRequest, { params }: Params) {
  const { botId } = await params;
  if (!(await hasConversations(botId))) return NextResponse.json({ error: "Not a project's chat" }, { status: 404 });
  return NextResponse.json({ settled: await settleFinished(botId) });
}
