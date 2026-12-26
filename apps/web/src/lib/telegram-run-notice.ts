// A run ended while nobody was asking from Telegram: say so in Telegram, with
// the answer and its choices as buttons. Pure parts here; the sending is
// services/telegram-notify.ts.

import { parseChoices } from "./bot-choices";
import { escapeHtml } from "./telegram";
import { choiceButtons, clipReply, followUpRow, sessionIcon, type Button } from "./telegram-sessions";

/** A finished run that went well is worth a message only when it took a while: the quick ones were watched. */
export const QUIET_BELOW_MS = 45_000;

export type NoticeRun = {
  id: string;
  status: string;
  needsInput: boolean;
  result: string | null;
  error: string | null;
  durationMs: number | null;
  botId: string;
  conversationId: string | null;
  botName: string;
  projectName: string | null;
  title: string | null;
  /** Bots with a computer of their own have no project. */
  standalone: boolean;
};

/** Does this run earn a message: it failed, it asks you something, or it was long. Pure. */
export function earnsNotice(run: Pick<NoticeRun, "status" | "needsInput" | "durationMs">): boolean {
  if (run.status === "error") return true;
  if (run.status !== "completed") return false;
  return run.needsInput || (run.durationMs ?? 0) >= QUIET_BELOW_MS;
}

/** The message and buttons for a run's end. Pure. */
export function noticeFor(run: NoticeRun, alreadyChatting: boolean): { text: string; keyboard: Button[][] } {
  const failed = run.status === "error";
  const choices = failed ? null : parseChoices(run.result);
  const raw = failed ? (run.error ?? "The run failed") : (run.result ?? "");
  const body = clipReply(choices ? choices.body : raw, 1500);
  const where = run.standalone ? `🤖 ${run.botName}` : `${run.projectName ?? "?"}${run.title ? ` · ${run.title}` : ""}`;
  const state = failed ? "failed" : run.needsInput ? "needs you" : "finished";
  const tag = run.conversationId ? `#conv_${run.conversationId}` : run.standalone ? `#bot_${run.botId}` : `#ask_${run.botId}`;
  const text = [
    `${sessionIcon({ status: run.status, needsInput: run.needsInput })} <b>${escapeHtml(where)}</b> · ${state}`,
    ...(body ? ["", escapeHtml(body)] : []),
    ...(choices ? ["", `<b>${escapeHtml(choices.question)}</b>`] : []),
    "",
    tag,
  ].join("\n");
  const keyboard: Button[][] = choices ? choiceButtons(run.id, choices.options) : [];
  if (run.conversationId) keyboard.push(followUpRow(`nx:v:${run.conversationId}`, `nx:m:${run.conversationId}`, alreadyChatting));
  else if (run.standalone) keyboard.push(followUpRow(`nx:o:${run.botId}`, `nx:n:${run.botId}`, alreadyChatting));
  else keyboard.push(followUpRow("nx:s", `nx:a:${run.botId}`, alreadyChatting));
  return { text, keyboard };
}
