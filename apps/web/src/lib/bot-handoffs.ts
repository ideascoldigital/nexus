// Bots talking to each other (spec 31). A bot messages a teammate by ending a
// reply with a block:
//
//   ```handoff
//   {"to": "Creative Designer", "message": "Need a banner for the launch: …"}
//   ```
//
// Nexus queues that message on the teammate (waking its computer). The
// teammate sees who it is from, works on it, and can answer the same way.
// A hop count rides along, so two bots cannot bounce messages forever.
// Pure and client-safe: the chat, the inbox, the manager share it.

export const HANDOFF_FENCE = "handoff";
/** Longest chain of bot→bot messages started by one human request. */
export const MAX_HANDOFF_HOPS = 4;

/**
 * `to` is a teammate's name or a link to a chat or one of its conversations
 * (botLink). `reply`: the sender needs the answer to continue — Nexus brings it
 * back when the teammate is done.
 */
export type HandoffSpec = { to: string; message: string; reply?: boolean };

const BLOCK = new RegExp("```" + HANDOFF_FENCE + "[ \\t]*\\n([\\s\\S]*?)\\n?```", "g");

/** Handoff blocks in a reply, and the reply without them. Malformed blocks are dropped. */
export function parseHandoffBlocks(text: string | null | undefined): { body: string; handoffs: HandoffSpec[] } {
  if (!text) return { body: "", handoffs: [] };
  const handoffs: HandoffSpec[] = [];
  const body = text.replace(BLOCK, (_, json: string) => {
    try {
      const d = JSON.parse(json.trim()) as Record<string, unknown>;
      if (typeof d.to === "string" && d.to.trim() && typeof d.message === "string" && d.message.trim()) {
        handoffs.push({
          // Room for a link to a conversation (botLink), not only a name.
          to: d.to.trim().slice(0, 400),
          message: d.message.trim().slice(0, 20_000),
          ...(d.reply === true ? { reply: true } : {}),
        });
      }
    } catch {
      // not JSON: ignore the block
    }
    return "";
  });
  return { body: body.trim(), handoffs };
}

// ---- The message a teammate receives ----------------------------------------

// [nexux:from:<fromBotId>:<hop>:<sourceRunId>] <fromName>
// sourceRunId is the sender's run that wrote the handoff — the thread it hangs off.
// A trailing ":r" means the sender wants the answer back.
const TAG = /^\[nexux:from:([\w-]+):(\d+)(?::([\w-]+))?(:r)?\] ([^\n]*)\n?([\s\S]*)$/;

export type HandoffRun = {
  fromId: string;
  fromName: string;
  hop: number;
  sourceRunId: string | null;
  wantsReply: boolean;
  message: string;
};

/** Stored as the teammate's run prompt: who it is from, the hop, the thread, the message. */
export function renderHandoffPrompt(h: {
  fromId: string;
  fromName: string;
  hop: number;
  sourceRunId?: string | null;
  wantsReply?: boolean;
  message: string;
}): string {
  const src = h.sourceRunId ? `:${h.sourceRunId}` : "";
  return `[nexux:from:${h.fromId}:${h.hop}${src}${h.sourceRunId && h.wantsReply ? ":r" : ""}] ${h.fromName}\n${h.message}`;
}

export function handoffRun(prompt: string): HandoffRun | null {
  if (!prompt.startsWith("[nexux:from:")) return null;
  const m = prompt.match(TAG);
  return m
    ? {
        fromId: m[1]!,
        hop: Number(m[2]),
        sourceRunId: m[3] ?? null,
        wantsReply: Boolean(m[4]),
        fromName: m[5]!.trim(),
        message: m[6]!.trim(),
      }
    : null;
}

// ---- The answer coming back to the sender -----------------------------------

const REPLY_TAG = /^\[nexux:reply:([\w-]+):(\d+)\] ([^\n]*)\n?([\s\S]*)$/;

/** Stored on the sender when a teammate it asked (reply: true) is done. */
export function renderReplyPrompt(r: { teammateId: string; teammateName: string; hop: number; answer: string }): string {
  return `[nexux:reply:${r.teammateId}:${r.hop}] ${r.teammateName}\n${r.answer}`;
}

export function replyRun(prompt: string): { teammateId: string; teammateName: string; hop: number; answer: string } | null {
  if (!prompt.startsWith("[nexux:reply:")) return null;
  const m = prompt.match(REPLY_TAG);
  return m ? { teammateId: m[1]!, hop: Number(m[2]), teammateName: m[3]!.trim(), answer: m[4]!.trim() } : null;
}

/** How far back a teammate's request still waits on the user for its answer. */
export const OWED_REPLY_MS = 24 * 60 * 60_000;

/**
 * The teammate request (reply: true) that a finished run answers, if any. A
 * request whose reply asked the user something doesn't answer the teammate
 * yet. The answer goes back when a later run (the user's answer, a wake after
 * an approval on their phone) finishes without asking again, so the teammate
 * gets the result itself and not "approve it on your phone". `earlier` are the
 * runs before it, newest first; `asked` tells a reply that waits on the user.
 */
export function owedReply<R extends { prompt: string; result: string | null; createdAt: Date }>(
  run: { prompt: string; result: string | null },
  earlier: R[],
  asked: (result: string | null) => boolean,
  now = new Date(),
): HandoffRun | null {
  if (asked(run.result)) return null;
  const own = handoffRun(run.prompt);
  if (own) return own.wantsReply ? own : null;
  for (const e of earlier) {
    if (!asked(e.result)) return null;
    const h = handoffRun(e.prompt);
    if (h) return h.wantsReply && now.getTime() - e.createdAt.getTime() <= OWED_REPLY_MS ? h : null;
  }
  return null;
}

export function replyForClaude(r: { teammateName: string; answer: string }): string {
  return [
    `Your teammate "${r.teammateName}" answered what you asked them (the user already saw it in the thread):`,
    "",
    r.answer,
    "",
    "Continue the task you were doing for the user with it. Don't repeat their answer back; add what you were going to do (decide, combine, deliver).",
  ].join("\n");
}

/** The prompt prefix every handoff from `fromId` starts with — to find a bot's threads. */
export function handoffPrefix(fromId: string): string {
  return `[nexux:from:${fromId}:`;
}

/** What the teammate's Claude reads: clearly a colleague, not the user. */
export function handoffForClaude(h: { fromName: string; message: string; wantsReply?: boolean }): string {
  return [
    `Message from your teammate "${h.fromName}" (another bot on the user's team — not the user):`,
    "",
    h.message,
    "",
    `Do what it asks if it fits your job. Your reply shows in a thread under ${h.fromName}'s message, where the user reads it: start with one short line (e.g. "Me encargo." / "On it.") and then the result.${h.wantsReply ? ` ${h.fromName} gets your reply automatically when you finish — put the result itself in it. If you must ask the user first, ${h.fromName} gets the reply you write after they act, not the question.` : ""} If the user has to approve or decide, ask them right there. Do NOT message ${h.fromName} back just to acknowledge, confirm or say it's done. Hand back to "${h.fromName}" only when they must act on something else. If it does not fit your job, say so briefly and suggest who on the team fits better.`,
  ].join("\n");
}

/** Match a handoff's `to` against the team, case- and space-insensitively. */
export function findTeammate<B extends { id: string; name: string }>(team: B[], to: string): B | null {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const want = norm(to);
  return team.find((b) => norm(b.name) === want) ?? null;
}

// ---- Links to a chat, or to one conversation of a project's chat -------------
//
// "Copy link" on a conversation gives nexus://chat/<bot>/<conversation>: no host
// or port (the desktop app binds a new one each launch) and nothing a browser
// opens. A chat shows it as the names it points to; pasted into a message it
// names that conversation, and a handoff with the link in "to" lands there and
// nowhere else. The older <origin>/bots?bot=…&conversation=… form still counts,
// by its path and ids only: inside a bot's computer its host is rewritten.

export type BotLink = { botId: string; conversationId: string | null };

const ID = /^[\w-]{1,64}$/;
/** A link to a chat as it appears in text; parseBotLink tells whether it is one. */
export const BOT_LINK_SOURCE = String.raw`(?:\bnexus:\/\/chat\/[\w/-]+|\bhttps?:\/\/[^\s<>()[\]"'\x60]+\/bots\?[^\s<>()[\]"'\x60]+)`;
const LINK = new RegExp(BOT_LINK_SOURCE, "g");

export function botLink(botId: string, conversationId?: string | null): string {
  return `nexus://chat/${botId}${conversationId ? `/${conversationId}` : ""}`;
}

/** Where the bots screen shows a link's chat, in this window. */
export function botPath({ botId, conversationId }: BotLink): string {
  const q = new URLSearchParams({ bot: botId });
  if (conversationId) q.set("conversation", conversationId);
  return `/bots?${q}`;
}

/** The chat (and conversation) a link names, or null when it is not one of ours. */
export function parseBotLink(text: string): BotLink | null {
  const s = text.trim().replace(/[.,;:!?]+$/, "");
  const ids = (botId: string | null, conversationId: string | null): BotLink | null =>
    botId && ID.test(botId) && (!conversationId || ID.test(conversationId)) ? { botId, conversationId: conversationId || null } : null;
  const app = s.match(/^nexus:\/\/chat\/([^/]+)(?:\/([^/]+))?\/?$/);
  if (app) return ids(app[1], app[2] ?? null);
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !/\/bots\/?$/.test(url.pathname)) return null;
  return ids(url.searchParams.get("bot"), url.searchParams.get("conversation"));
}

/** The chat links in a message, each once. */
export function botLinksIn(text: string): string[] {
  const found = (text.match(LINK) ?? []).map((l) => l.replace(/[.,;:!?]+$/, "")).filter((l) => parseBotLink(l));
  return [...new Set(found)];
}

/** How to write to the chats a message links to, or null when it links to none. Pure, for tests. */
export function linkNote(text: string): string | null {
  const links = botLinksIn(text);
  if (links.length === 0) return null;
  return [
    `(Nexus: ${links.join(", ")} ${links.length === 1 ? "is a link" : "are links"} to a chat in Nexus, or to one conversation of it. To write to it, end your reply with this block, with the link itself in "to" (add "reply": true when you need its answer back to continue):`,
    "```" + HANDOFF_FENCE,
    JSON.stringify({ to: links[0], message: "<what it must do or know, self-contained>" }),
    "```",
    "Nexus delivers it to that exact conversation when your reply ends. Don't open the link in a browser or look for it with tools.)",
  ].join("\n");
}

/** A message plus linkNote, when it links to a chat. */
export function withLinkNote(prompt: string): string {
  const note = linkNote(prompt);
  return note ? `${prompt}\n\n${note}` : prompt;
}
