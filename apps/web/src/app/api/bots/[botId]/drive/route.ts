import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { checkVault } from "@/lib/bot-vault-access";
import { DRIVE_KIND_NAMES } from "@/lib/google-drive";
import { runDriveTool, type DriveCall } from "@/services/drive-tools";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

const TOKEN_HEADER = "x-nexux-vault-token";
const OUTSIDE = { error: "drive: not available outside a running task" };

const account = z.string().max(320).optional();
const fileId = z.string().min(1).max(2048);
const kinds = DRIVE_KIND_NAMES as [string, ...string[]];

const schema = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("accounts") }),
  z.object({
    tool: z.literal("search"),
    account,
    query: z.string().max(300).optional(),
    kind: z.enum(kinds).optional(),
    folderId: z.string().max(2048).optional(),
    max: z.number().int().min(1).max(100).optional(),
  }),
  z.object({ tool: z.literal("read"), account, fileId, offset: z.number().int().min(0).optional() }),
  z.object({ tool: z.literal("download"), account, fileId }),
  z.object({ tool: z.literal("create_folder"), account, name: z.string().min(1).max(255), parentId: z.string().max(2048).optional() }),
  z.object({
    tool: z.literal("create_file"),
    account,
    name: z.string().min(1).max(255),
    content: z.string().max(5_000_000).optional(),
    // 25 MB of bytes is about 34 MB of base64.
    base64: z.string().max(35_000_000).optional(),
    mimeType: z.string().max(255).optional(),
    folderId: z.string().max(2048).optional(),
    convertTo: z.enum(["document", "spreadsheet", "presentation"]).optional(),
    description: z.string().max(2000).optional(),
  }),
]);

/**
 * The Drive MCP server inside a bot's computer relays here (spec 41), the way
 * Gmail's and Calendar's do: it holds only its prompt's token, and Nexus calls
 * Google with the account's own token.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  if (!checkVault(req.headers.get(TOKEN_HEADER), botId)) return NextResponse.json(OUTSIDE, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const why = parsed.error.issues.map((i) => `${i.path.join(".") || "input"} ${i.message}`).join("; ");
    return NextResponse.json({ error: `drive: ${why}` }, { status: 400 });
  }
  const out = await runDriveTool(botId, parsed.data as DriveCall);
  return out.ok ? NextResponse.json(out.result) : NextResponse.json({ error: out.error }, { status: out.status });
}
