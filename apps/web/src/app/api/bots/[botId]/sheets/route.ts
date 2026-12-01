import { NextRequest, NextResponse } from "next/server";

import { checkVault } from "@/lib/bot-vault-access";
import { parseCall } from "@/services/gmail-tools";
import { runSheetsTool, sheetsCallSchema } from "@/services/sheets-tools";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

const TOKEN_HEADER = "x-nexux-vault-token";
const OUTSIDE = { error: "sheets: not available outside a running task" };

/**
 * The Sheets MCP server inside a bot's computer relays here (spec 42), the way
 * Gmail's, Calendar's and Drive's do: it holds only its prompt's token, and
 * Nexus calls Google with the account's own token.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  if (!checkVault(req.headers.get(TOKEN_HEADER), botId)) return NextResponse.json(OUTSIDE, { status: 401 });
  const parsed = parseCall(sheetsCallSchema, await req.json().catch(() => null), "sheets");
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  const out = await runSheetsTool(botId, parsed.call);
  return out.ok ? NextResponse.json(out.result) : NextResponse.json({ error: out.error }, { status: out.status });
}
