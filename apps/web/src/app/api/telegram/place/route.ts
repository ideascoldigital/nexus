import { NextResponse } from "next/server";
import { z } from "zod";

import { localRequestRejection } from "@/lib/local-request";
import { callApi, getBotToken, getBotTopics, getBotUsername, getGlobalChatId } from "@/lib/telegram";
import { groupOf, isMuted, placeName, setGroup, setMuted, type Place } from "@/lib/telegram-places";

export const dynamic = "force-dynamic";

/** Where one chat's Telegram goes (lib/telegram-places): what its settings show. */
export type TelegramPlaceView = {
  /** A bot token is saved. */
  configured: boolean;
  username: string | null;
  /** The main chat is linked (Connect apps → Telegram). */
  mainLinked: boolean;
  /** The main chat has topics: without a group, it gets one there. */
  mainTopics: boolean;
  muted: boolean;
  group: null | {
    id: string;
    /** Null when Telegram does not know it (the bot was removed, or a wrong id). */
    title: string | null;
    forum: boolean;
    /** The bot is an admin there: it reads every message, not only commands. */
    admin: boolean | null;
  };
};

const placeSchema = z.object({ k: z.enum(["proj", "bot"]), id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) });

function placeFrom(url: string): Place | null {
  const q = new URL(url).searchParams;
  const parsed = placeSchema.safeParse({ k: q.get("k"), id: q.get("id") });
  return parsed.success ? parsed.data : null;
}

export async function GET(req: Request) {
  const place = placeFrom(req.url);
  if (!place) return NextResponse.json({ error: "k (proj or bot) and id are required" }, { status: 400 });
  if (!(await placeName(place))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const token = await getBotToken();
  const [username, main, muted, groupId] = await Promise.all([getBotUsername(), getGlobalChatId(), isMuted(place), groupOf(place)]);
  let group: TelegramPlaceView["group"] = null;
  if (groupId) {
    const chat = token ? ((await callApi(token, "getChat", { chat_id: groupId })) as { title?: string; is_forum?: boolean } | null) : null;
    const botId = token?.split(":")[0];
    const member = token && botId ? ((await callApi(token, "getChatMember", { chat_id: groupId, user_id: Number(botId) })) as { status?: string } | null) : null;
    group = {
      id: groupId,
      title: chat?.title ?? null,
      forum: chat?.is_forum === true,
      admin: member?.status ? member.status === "administrator" || member.status === "creator" : null,
    };
  }
  const body: TelegramPlaceView = {
    configured: username !== null,
    username,
    mainLinked: !!main,
    mainTopics: username !== null && (await getBotTopics()),
    muted,
    group,
  };
  return NextResponse.json(body);
}

const patchSchema = placeSchema.extend({
  muted: z.boolean().optional(),
  /** null unlinks the group (back to the main chat); a string is a chat id typed by hand. */
  group: z.string().trim().regex(/^-?\d{1,20}$/).nullable().optional(),
});

/** Mute, unlink, or (by hand) set the group. Local requests only: it moves where Nexus's control goes. */
export async function PATCH(req: Request) {
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const { k, id, muted, group } = parsed.data;
  const place: Place = { k, id };
  if (!(await placeName(place))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (muted !== undefined) await setMuted(place, muted);
  if (group !== undefined) await setGroup(place, group);
  return NextResponse.json({ ok: true });
}
