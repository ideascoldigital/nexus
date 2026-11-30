import { NextRequest, NextResponse } from "next/server";
import { checkVault } from "@/lib/bot-vault-access";
import { gmailCallSchema, parseCall, runGmailTool } from "@/services/gmail-tools";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

const TOKEN_HEADER = "x-nexux-vault-token";
const OUTSIDE = { error: "gmail: not available outside a running task" };

/**
 * The Gmail MCP server inside a bot's computer relays here (spec 34). It holds
 * no Google token, only the token of the prompt the bot is running now; Nexus
 * makes the call with the account's own token, refreshed and sealed here.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  if (!checkVault(req.headers.get(TOKEN_HEADER), botId)) return NextResponse.json(OUTSIDE, { status: 401 });
  const out = await runGmailTool(botId, { tool: "accounts" });
  return NextResponse.json(out.ok ? out.result : []);
}

export async function POST(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  if (!checkVault(req.headers.get(TOKEN_HEADER), botId)) return NextResponse.json(OUTSIDE, { status: 401 });
  const parsed = parseCall(gmailCallSchema, await req.json().catch(() => null), "gmail");
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  const out = await runGmailTool(botId, parsed.call);
  return out.ok ? NextResponse.json(out.result) : NextResponse.json({ error: out.error }, { status: out.status });
}
