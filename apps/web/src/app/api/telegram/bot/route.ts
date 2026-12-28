import { NextResponse } from "next/server";
import { getBotTopics, getBotUsername } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/** Bot identity for t.me deep links (never the token). */
export async function GET() {
  const username = await getBotUsername();
  // Topics in the private chat: the bot's Threaded Mode, from @BotFather.
  const topics = username !== null && (await getBotTopics());
  return NextResponse.json({ configured: username !== null, username, topics });
}
