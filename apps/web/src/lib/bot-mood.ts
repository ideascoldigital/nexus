// How a bot's face looks, from what its chat is doing right now. Pure, so the
// inbox, the chat header and anything else that draws a face agree.
//
//   working  it is on a task: a gentle bob, eyes moving as it reads
//   waiting  it asked you something, or finished and you have not looked: a small hop now and then
//   idle     nothing going on, but awake: it blinks
//   sleeping its computer is off (a bot with one): eyes shut, slow breathing
//   error    its computer failed: still, eyes down

import type { ConversationState } from "./bot-conversations";

export type BotMood = "working" | "waiting" | "idle" | "sleeping" | "error";

export type MoodSource = {
  kind: string;
  activity: "off" | "starting" | "idle" | "working" | "error";
  /** A chat run queued or running (a chat has no computer, so `activity` cannot say). */
  busy?: boolean;
  needsInput: boolean;
  conversations: { id: string; state: ConversationState; settledAt: string | null }[] | null;
};

const FROM_STATE: Record<ConversationState, BotMood> = {
  working: "working",
  waiting: "waiting",
  unread: "waiting",
  quiet: "idle",
};

/** The face for a bot, or for one of its conversations when `conversationId` names it. */
export function botMood(b: MoodSource, conversationId?: string | null): BotMood {
  if (b.conversations) {
    const one = conversationId ? b.conversations.find((c) => c.id === conversationId) : undefined;
    if (one) return FROM_STATE[one.state];
    const open = b.conversations.filter((c) => !c.settledAt);
    if (open.some((c) => c.state === "working")) return "working";
    if (open.some((c) => c.state === "waiting" || c.state === "unread")) return "waiting";
    return "idle";
  }
  if (b.kind === "nexus") {
    if (b.busy) return "working";
    return b.needsInput ? "waiting" : "idle";
  }
  switch (b.activity) {
    case "off":
      return "sleeping";
    case "starting":
    case "working":
      return "working";
    case "error":
      return "error";
    default:
      return b.needsInput ? "waiting" : "idle";
  }
}
