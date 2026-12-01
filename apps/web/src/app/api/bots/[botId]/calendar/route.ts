import { NextRequest, NextResponse } from "next/server";

import { checkVault } from "@/lib/bot-vault-access";
import { calendarCallSchema, runCalendarTool } from "@/services/calendar-tools";
import { parseCall } from "@/services/gmail-tools";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

const TOKEN_HEADER = "x-nexux-vault-token";
const OUTSIDE = { error: "calendar: not available outside a running task" };

/**
 * The Calendar MCP server inside a bot's computer relays here (spec 36), the
 * way Gmail's does (spec 34): it holds only its prompt's token, and Nexus calls
 * Google with the account's own token.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  if (!checkVault(req.headers.get(TOKEN_HEADER), botId)) return NextResponse.json(OUTSIDE, { status: 401 });
  const out = await runCalendarTool(botId, { tool: "accounts" });
  return NextResponse.json(out.ok ? out.result : []);
}

export async function POST(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  if (!checkVault(req.headers.get(TOKEN_HEADER), botId)) return NextResponse.json(OUTSIDE, { status: 401 });
  const parsed = parseCall(calendarCallSchema, await req.json().catch(() => null), "calendar");
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  const out = await runCalendarTool(botId, parsed.call);
  return out.ok ? NextResponse.json(out.result) : NextResponse.json({ error: out.error }, { status: out.status });
}
