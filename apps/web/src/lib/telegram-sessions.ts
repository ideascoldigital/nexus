// Ask about the project chats ("sessions") and start work in them from
// Telegram.
//   /sessions            the conversations working or recently active, each
//                        carrying a #conv_<id> tag
//   reply to one         queues that text as the next message of that
//                        conversation, and the answer comes back here
//   /ask <project> <txt> a message in the project's open conversation
// Same scope rule as the other commands: scope null (the global chat) sees
// every project, a project chat only its own.

import { prisma } from "@nexux/db";

import { escapeHtml, sendTelegramMessage, type ChatScope } from "./telegram";

export const TAG_CONV = /#conv_([a-z0-9]+)/i;

const LIST_LIMIT = 8;
/** How long the reply is awaited before giving up (the run itself goes on). */
const WAIT_MS = 30 * 60 * 1000;
const POLL_MS = 3000;
const MAX_REPLY = 3500;

type RunState = { status: string; error: string | null } | null;

export function sessionIcon(run: RunState): string {
  if (!run) return "💤";
  if (run.status === "running" || run.status === "queued") return "⏳";
  if (run.status === "error") return "❌";
  if (run.status === "canceled") return "⏹";
  return "✅";
}

/** The text of a reply, cut for a chat message; the whole thing stays in Nexus. */
export function clipReply(text: string, max = MAX_REPLY): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}

export function parseAsk(text: string): { project: string; prompt: string } | null {
  const m = text.match(/^\/ask(?:@\S+)?\s+("[^"]+"|'[^']+'|\S+)\s+([\s\S]+)$/);
  if (!m) return null;
  return { project: m[1].replace(/^["']|["']$/g, ""), prompt: m[2].trim() };
}

export async function listSessions(scope: ChatScope): Promise<string> {
  const convs = await prisma.botConversation.findMany({
    where: { settledAt: null, bot: scope ? { projectId: { in: [...scope] } } : { projectId: { not: null } } },
    orderBy: { lastActivityAt: "desc" },
    take: LIST_LIMIT,
    include: {
      bot: { select: { project: { select: { name: true } } } },
      runs: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, error: true, result: true } },
    },
  });
  if (convs.length === 0) return "No project conversations yet.";
  const lines = convs.map((c) => {
    const last = c.runs[0] ?? null;
    const snippet = last?.result ? `\n<i>${escapeHtml(clipReply(last.result.replace(/\s+/g, " "), 140))}</i>` : "";
    return `${sessionIcon(last)} <b>${escapeHtml(c.title ?? "Untitled")}</b>\n<code>${escapeHtml(c.bot.project?.name ?? "?")}</code> · ${c.place}${snippet}\n#conv_${c.id}`;
  });
  return [...lines, "↩️ Reply to one to send it a message, or /ask &lt;project&gt; &lt;text&gt;."].join("\n\n");
}

async function conversationScopeOk(scope: ChatScope, botProjectId: string | null): Promise<boolean> {
  return !scope || (botProjectId !== null && scope.has(botProjectId));
}

/** Queue a message in a conversation and send its answer to the chat when it is in. */
async function sendAndRelay(
  botId: string,
  conversationId: string | null,
  prompt: string,
  chatId: string,
  token: string | null,
): Promise<void> {
  const { enqueueNexusPrompt } = await import("./nexus-assistant");
  const run = await enqueueNexusPrompt(botId, prompt, { conversationId });
  void relayAnswer(run.id, run.conversationId ?? conversationId, chatId, token);
}

async function relayAnswer(runId: string, conversationId: string | null, chatId: string, token: string | null) {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const run = await prisma.botRun.findUnique({ where: { id: runId }, select: { status: true, result: true, error: true } });
    if (!run) return;
    if (run.status === "queued" || run.status === "running") continue;
    const tag = conversationId ? `\n\n#conv_${conversationId}` : "";
    const body =
      run.status === "completed"
        ? escapeHtml(clipReply(run.result ?? "(no reply)"))
        : run.status === "canceled"
          ? "⏹ Stopped."
          : `❌ ${escapeHtml(run.error ?? "The run failed")}`;
    await sendTelegramMessage(`${body}${tag}`, chatId, token);
    return;
  }
}

/** A reply to a #conv_ message: the text becomes that conversation's next message. */
export async function replyToConversation(
  scope: ChatScope,
  convId: string,
  prompt: string,
  chatId: string,
  token: string | null,
): Promise<string> {
  const conv = await prisma.botConversation.findUnique({
    where: { id: convId },
    select: { id: true, botId: true, settledAt: true, bot: { select: { projectId: true } } },
  });
  if (!conv) return "Conversation not found — it may have been deleted.";
  if (!(await conversationScopeOk(scope, conv.bot.projectId))) return "That conversation belongs to another project's chat.";
  if (conv.settledAt) return "That conversation is marked done. Start a new one with /ask.";
  await sendAndRelay(conv.botId, conv.id, prompt, chatId, token);
  return "💬 Sent — I'll answer here when it finishes.";
}

/** `/ask <project> <text>`: the project's open conversation. */
export async function askProject(scope: ChatScope, text: string, chatId: string, token: string | null): Promise<string> {
  const ask = parseAsk(text);
  if (!ask) return "Use /ask &lt;project&gt; &lt;what to do&gt; (quote a name with spaces).";
  const bots = await prisma.bot.findMany({
    where: { kind: "nexus", projectId: scope ? { in: [...scope] } : { not: null } },
    select: { id: true, project: { select: { name: true } } },
  });
  const wanted = ask.project.toLowerCase();
  const matches = bots.filter((b) => (b.project?.name ?? "").toLowerCase().includes(wanted));
  const exact = matches.filter((b) => (b.project?.name ?? "").toLowerCase() === wanted);
  const pick = exact.length === 1 ? exact : matches;
  if (pick.length === 0) return `No project matches “${escapeHtml(ask.project)}”.`;
  if (pick.length > 1) {
    return `“${escapeHtml(ask.project)}” matches ${pick.map((b) => `<code>${escapeHtml(b.project?.name ?? "")}</code>`).join(", ")} — be more specific.`;
  }
  await sendAndRelay(pick[0].id, null, ask.prompt, chatId, token);
  return `💬 Sent to <code>${escapeHtml(pick[0].project?.name ?? "")}</code> — I'll answer here when it finishes.`;
}
