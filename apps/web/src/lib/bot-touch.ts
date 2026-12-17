// A touch a bot writes for the user to approve (spec 43): the same shape
// `bot-mail.ts` gives email, widened past mail to any channel.
//
//   ```touch
//   {"channel":"whatsapp-web","to":"+57310…","prospect":"Colegio San José",
//    "touch":2,"of":4,"previous":"Toque 1, hace 3 días: presentación. Sin respuesta.",
//    "text":"Buenos días. Le dejé armado…","review":"Ana: le quité el eslogan."}
//   ```
//
// The chat shows each one as an editable card with Discard and Send. Send
// queues a run on the same bot carrying the final text, which it sends from the
// channel it is signed into — Nexus holds no channel credentials.
//
// The bot cannot send by itself: "un sí explícito para cada envío; un plan
// acordado no autoriza enviar" is the rule the whole team depends on, and the
// tap that approves is an API call, not chat text the model could write for
// itself (`nexus-confirmations.ts`).
//
// Pure and client-safe: the chat, the API and the manager share it.

import { channelById, type ChannelDescriptor } from "@/lib/bot-channels";

export const TOUCH_FENCE = "touch";

export type TouchDraft = {
  /** A channel id from `bot-channels`. */
  channel: string;
  /** Phone, handle or address, as that channel addresses people. */
  to: string;
  /** The organisation, for the card's header and for the sheet. */
  prospect?: string;
  /** Which touch of the cadence this is, and how many it allows. */
  touch?: number;
  of?: number;
  /** What the last touch was and how it went, so the card shows it is not a repeat. */
  previous?: string;
  text: string;
  /** What the reviewer bot changed (spec 43: the anti-AI filter is a teammate). */
  review?: string;
};

export type TouchState = Record<
  string,
  | { status: "discarded" }
  /** Handed to the bot: it sends from the channel it is signed into. */
  | { status: "sent"; runId: string }
  /** Sent by Nexus through an API channel, as it went out. */
  | { status: "delivered"; touch: TouchDraft; at: string }
  /**
   * Approved with the rest of its reply in one go (D-126) and waiting its turn:
   * `at` is when it is due, and the minute tick hands it to the bot then, one at
   * a time at the channel's pace — a dozen WhatsApp messages in a dozen seconds
   * is how a number gets reported. Approved as read, so not editable; Discard
   * still takes it back until it leaves.
   */
  | { status: "scheduled"; touch: TouchDraft; at: string }
>;

const BLOCK = new RegExp("```" + TOUCH_FENCE + "[ \\t]*\\n([\\s\\S]*?)\\n?```", "g");

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max ? Math.trunc(v) : undefined;

/** A touch from loose JSON, or null without a channel, a recipient or anything to say. */
export function toTouchDraft(d: unknown): TouchDraft | null {
  if (!d || typeof d !== "object") return null;
  const o = d as Record<string, unknown>;
  const channel = str(o.channel, 40);
  const to = str(o.to, 200);
  const text = typeof o.text === "string" ? o.text.replace(/\s+$/, "").slice(0, 10_000) : "";
  if (!channel || !channelById(channel) || !to || !text.trim()) return null;
  const prospect = str(o.prospect, 160);
  const previous = str(o.previous, 600);
  const review = str(o.review, 600);
  return {
    channel,
    to,
    ...(prospect ? { prospect } : {}),
    ...(num(o.touch, 50) ? { touch: num(o.touch, 50) } : {}),
    ...(num(o.of, 50) ? { of: num(o.of, 50) } : {}),
    ...(previous ? { previous } : {}),
    text: text.replace(/^\s*\n/, ""),
    ...(review ? { review } : {}),
  };
}

/** Touch blocks in a reply, and the reply without them. Malformed blocks are dropped. */
export function parseTouchBlocks(text: string | null | undefined): { body: string; touches: TouchDraft[] } {
  if (!text) return { body: "", touches: [] };
  const touches: TouchDraft[] = [];
  const body = text.replace(BLOCK, (_, json: string) => {
    try {
      const t = toTouchDraft(JSON.parse(json.trim()));
      if (t) touches.push(t);
    } catch {
      // not JSON: ignore the block
    }
    return "";
  });
  return { body: body.trim(), touches };
}

export function parseTouchState(raw: string | null | undefined): TouchState {
  if (!raw) return {};
  try {
    const d = JSON.parse(raw) as unknown;
    return d && typeof d === "object" && !Array.isArray(d) ? (d as TouchState) : {};
  } catch {
    return {};
  }
}

/** The touches approved in a batch that are due, oldest first — what the tick hands over. */
export function dueTouches(state: TouchState, now: Date = new Date()): { index: number; touch: TouchDraft; at: string }[] {
  const due = [];
  for (const [key, entry] of Object.entries(state)) {
    if (entry?.status !== "scheduled") continue;
    const at = Date.parse(entry.at);
    if (Number.isFinite(at) && at <= now.getTime()) due.push({ index: Number(key), touch: entry.touch, at: entry.at });
  }
  return due.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.index - b.index);
}

// ---- The run that sends it -----------------------------------------------------

// [nexux:touch:<sourceRunId>:<index>:<channel>] <prospect or recipient>
// <the final draft, as JSON>
const TAG = /^\[nexux:touch:([\w-]+):(\d+):([\w-]+)\] ([^\n]*)\n([\s\S]*)$/;

export type TouchRun = { sourceRunId: string; index: number; touch: TouchDraft };

export function renderTouchPrompt(m: TouchRun): string {
  const head = (m.touch.prospect || m.touch.to).replace(/\n/g, " ");
  return `[nexux:touch:${m.sourceRunId}:${m.index}:${m.touch.channel}] ${head}\n${JSON.stringify(m.touch)}`;
}

export function touchRun(prompt: string): TouchRun | null {
  if (!prompt.startsWith("[nexux:touch:")) return null;
  const m = prompt.match(TAG);
  if (!m) return null;
  try {
    const touch = toTouchDraft(JSON.parse(m[5]!));
    return touch ? { sourceRunId: m[1]!, index: Number(m[2]), touch } : null;
  } catch {
    return null;
  }
}

/** What the bot's Claude reads when the user approves a touch on its card. */
export function touchForClaude(touch: TouchDraft): string {
  const c: ChannelDescriptor | null = channelById(touch.channel);
  const who = touch.prospect ? `${touch.prospect} (${touch.to})` : touch.to;
  const how = c?.caps.browser && c.url
    ? [
        `- Open ${c.url} in your browser, find the chat with ${touch.to} and send the text below as ONE message.`,
        "- Check the conversation: if you had already sent this text, do NOT send it again — say so instead.",
        "- If it asks for a sign-in, a captcha, or warns about unusual traffic: STOP, send nothing and tell the user.",
      ]
    : [
        `- Send it through the ${c?.label ?? touch.channel} tools you have, to ${touch.to}, exactly as written.`,
        "- If the channel refuses it (no open window, no approved template that fits), do not rewrite it to get around that: say what it refused.",
      ];
  return [
    `The user reviewed this message and pressed Send. Send it now to ${who} on ${c?.label ?? touch.channel}, exactly as written below — don't reword it, don't add a greeting or a signature it doesn't have.`,
    "",
    "Message (between the lines, verbatim):",
    "-----",
    touch.text,
    "-----",
    "",
    ...how,
    "- Then write the touch in the Toques tab: date, prospect, channel, touch number, what you sent, and leave the reply column empty.",
    "- Reply with one short line saying it went out, or why it did not. Don't write a touch block in this reply.",
  ].join("\n");
}
