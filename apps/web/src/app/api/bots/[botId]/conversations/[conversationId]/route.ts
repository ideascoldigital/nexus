import { prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { cancelBotRun } from "@/lib/bot-manager";
import { PLACE_KINDS } from "@/lib/conversation-places";
import { deleteConversationRow, reopenConversation, settleConversation } from "@/services/bot-conversations";
import { PlaceRefused, moveConversation } from "@/services/conversation-places";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string; conversationId: string }> };

const find = (botId: string, id: string) => prisma.botConversation.findFirst({ where: { id, botId } });

const patchSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  groupName: z.string().trim().max(60).nullable().optional(),
  settled: z.boolean().optional(),
  read: z.literal(true).optional(),
  place: z.object({ kind: z.enum(PLACE_KINDS), endpointId: z.string().nullish() }).optional(),
});

/** Rename, move to a group (null = no group), mark done or reopen, mark read, move to another place. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const { botId, conversationId } = await params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const conv = await find(botId, conversationId);
  if (!conv) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  const { title, groupName, settled, read, place } = parsed.data;
  let moved: { from: string; to: string } | null = null;
  if (place) {
    try {
      moved = await moveConversation(conv, { kind: place.kind, endpointId: place.kind === "sandbox" ? (place.endpointId ?? null) : null });
    } catch (err) {
      if (err instanceof PlaceRefused) return NextResponse.json({ error: err.message }, { status: 409 });
      throw err;
    }
  }
  if (title !== undefined || groupName !== undefined || read) {
    await prisma.botConversation.update({
      where: { id: conv.id },
      data: {
        ...(title !== undefined ? { title } : {}),
        ...(groupName !== undefined ? { groupName: groupName || null } : {}),
        ...(read ? { lastReadAt: new Date() } : {}),
      },
    });
  }
  let worktreeKept = false;
  if (settled === true && !conv.settledAt) worktreeKept = (await settleConversation(conv)).worktreeKept;
  if (settled === false && conv.settledAt) await reopenConversation(conv.id);
  return NextResponse.json({ ok: true, worktreeKept, moved });
}

/** Delete it: its messages go, its worktree goes when clean, its branch stays. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { botId, conversationId } = await params;
  const conv = await find(botId, conversationId);
  if (!conv) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  const pending = await prisma.botRun.findMany({
    where: { conversationId: conv.id, status: { in: ["queued", "running"] } },
    select: { id: true },
  });
  for (const r of pending) await cancelBotRun(botId, r.id);
  await deleteConversationRow(conv);
  return NextResponse.json({ ok: true });
}
