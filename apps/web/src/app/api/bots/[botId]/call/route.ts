import { NextRequest, NextResponse } from "next/server";

import { checkVault } from "@/lib/bot-vault-access";
import { callFromBot } from "@/services/run-calls";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

const TOKEN_HEADER = "x-nexux-vault-token";

/**
 * The call tool inside a bot's computer relays here, the way Gmail's does: it
 * holds only its prompt's token, so a bot can call the user only while one of
 * its tasks runs, and only as itself.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  if (!checkVault(req.headers.get(TOKEN_HEADER), botId)) {
    return NextResponse.json({ error: "call: not available outside a running task" }, { status: 401 });
  }
  const body = (await req.json().catch(() => null)) as { message?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message : "";
  const out = await callFromBot(botId, message);
  return out.ok
    ? NextResponse.json({ ok: true, calling: true, conversationId: out.conversationId })
    : NextResponse.json({ error: out.error }, { status: 400 });
}
