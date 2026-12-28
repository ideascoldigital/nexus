import { NextResponse } from "next/server";
import { z } from "zod";

import { localRequestRejection } from "@/lib/local-request";
import { getBotUsername } from "@/lib/telegram";
import { createGroupCode, groupLinkUrl, placeName } from "@/lib/telegram-places";

export const dynamic = "force-dynamic";

const schema = z.object({ k: z.enum(["proj", "bot"]), id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) });

/**
 * "Add to a group": a one-use link that opens Telegram's "add to a group" with the
 * bot as an admin; the group picked (or made) there becomes this chat's or
 * bot's. Local requests only (no auth on the sidecar, D-34).
 */
export async function POST(req: Request) {
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "k (proj or bot) and id are required" }, { status: 400 });
  if (!(await placeName(parsed.data))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const username = await getBotUsername();
  if (!username) {
    return NextResponse.json({ error: "Connect Telegram first (Connect apps → Telegram), so the link knows which bot to open." }, { status: 409 });
  }
  const { code, expiresAt } = await createGroupCode(parsed.data);
  return NextResponse.json({ url: groupLinkUrl(username, code), expiresAt });
}
