// A message cut off by a restart (an update, a reopen) is picked up again by
// itself: Nexus queues a continuation in the same conversation, whose Claude
// memory is kept, saying what happened. Pure rules here; recoverNexusChats
// (nexus-assistant.ts) applies them at boot.

import { isNexusNotice, RESUME_TAG } from "@/lib/nexus-cards";

/** An interruption older than this is not worth resuming: it was yesterday's work, and the person moved on. */
export const RESUME_MAX_AGE_MS = 6 * 60 * 60 * 1000;
/** How much of the interrupted request the continuation repeats. */
const ORIGINAL_MAX = 3000;

export type Interrupted = { prompt: string; startedAt: Date | null; createdAt: Date };

/**
 * Whether to resume what a restart cut off.
 *  - "again": it already was a continuation, cut off once more — a message that
 *    keeps taking Nexus down must not restart forever.
 *  - "notice": a prompt Nexus wrote itself (sandbox progress): not the user's work.
 *  - "old": too long ago.
 */
export function planResume(run: Interrupted, now = Date.now()): "resume" | "again" | "notice" | "old" {
  if (run.prompt.startsWith(RESUME_TAG)) return "again";
  if (isNexusNotice(run.prompt)) return "notice";
  const since = (run.startedAt ?? run.createdAt).getTime();
  return now - since > RESUME_MAX_AGE_MS ? "old" : "resume";
}

/** What the continuation says. It carries the original request, so it works even when Claude kept no memory of it. */
export function resumePrompt(original: string): string {
  const request = original.length > ORIGINAL_MAX ? `${original.slice(0, ORIGINAL_MAX)}…` : original;
  return [
    `${RESUME_TAG} Nexus restarted (an update or a reopen) while you were working on the request below, and it cut you off.`,
    "Pick it up where you left off. First look at what is already done — the files, git status, what is running — and do not repeat a step that already took effect: a push, a message or email sent, a sandbox launched, something installed.",
    "Then finish it and answer as if you had not been interrupted. Do not mention this note unless something was lost.",
    "",
    "The request was:",
    request,
  ].join("\n");
}
