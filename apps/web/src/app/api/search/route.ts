import { prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";
import { CHAT_SEARCH_MIN, chatHits } from "@/lib/chat-search";
import { getActiveWorkspaceId } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/** ⌘K's search over every chat in the active workspace: messages that mention `q`. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 200);
  if (q.length < CHAT_SEARCH_MIN) return NextResponse.json({ chats: [] });
  const workspaceId = await getActiveWorkspaceId();
  // SQLite's LIKE is case-insensitive for ASCII; chatHits re-checks each row
  // (and finds the snippet) in JS, which also covers accented letters' case.
  const rows = await prisma.botRun.findMany({
    where: {
      bot: { workspaceId },
      OR: [{ prompt: { contains: q } }, { result: { contains: q } }],
    },
    orderBy: { createdAt: "desc" },
    take: 60,
    select: {
      id: true,
      botId: true,
      prompt: true,
      result: true,
      createdAt: true,
      finishedAt: true,
      bot: { select: { name: true } },
    },
  });
  return NextResponse.json({ chats: chatHits(rows, q) });
}
