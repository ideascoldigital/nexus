import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { createConversation, hasConversations, listConversations } from "@/services/bot-conversations";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string }> };

/** A project chat's conversations (spec 44): open ones in attention order, then the latest done. */
export async function GET(_req: NextRequest, { params }: Params) {
  const { botId } = await params;
  if (!(await hasConversations(botId))) return NextResponse.json({ error: "Not a project's chat" }, { status: 404 });
  return NextResponse.json({ conversations: await listConversations(botId) });
}

const createSchema = z.object({
  title: z.string().trim().max(120).nullish(),
  groupName: z.string().trim().max(60).nullish(),
});

/** A new conversation: a clean memory, nothing asked. It gets its place on its first message. */
export async function POST(req: NextRequest, { params }: Params) {
  const { botId } = await params;
  const parsed = createSchema.safeParse((await req.json().catch(() => null)) ?? {});
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  if (!(await hasConversations(botId))) return NextResponse.json({ error: "Not a project's chat" }, { status: 404 });
  const conv = await createConversation(botId, parsed.data);
  return NextResponse.json({ id: conv.id }, { status: 201 });
}
