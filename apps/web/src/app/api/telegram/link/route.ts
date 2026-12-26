import { NextResponse } from "next/server";

import { localRequestRejection } from "@/lib/local-request";
import { getBotUsername } from "@/lib/telegram";
import { createLinkCode } from "@/lib/telegram-link";

export const dynamic = "force-dynamic";

export type LinkOffer = { url: string; expiresAt: number };

/**
 * A one-use link that makes the chat that opens it the main Telegram chat.
 * Local requests only (no auth on the sidecar, D-34): whoever can ask for it
 * can take over the bot's control of Nexus.
 */
export async function POST(req: Request) {
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const username = await getBotUsername();
  if (!username) {
    return NextResponse.json({ error: "Save the bot token first, so the link knows which bot to open." }, { status: 409 });
  }
  const { code, expiresAt } = await createLinkCode();
  const body: LinkOffer = { url: `https://t.me/${username}?start=link_${code}`, expiresAt };
  return NextResponse.json(body);
}
