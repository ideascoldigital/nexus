// A project chat's conversations (spec 44): what the inbox shows for each one
// and the names, branches and ports they get. Pure, for tests; the database
// and git side is services/bot-conversations.

/** The dot a conversation shows in the inbox. */
export type ConversationState = "working" | "waiting" | "unread" | "quiet";

export type ConversationLastRun = {
  status: string;
  needsInput: boolean;
  createdAt: Date | string;
  finishedAt: Date | string | null;
};

const time = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : 0);

/**
 * Working while something is queued or running; waiting when its last reply
 * asks you something and you have not looked yet; unread when it finished
 * after you last looked; quiet otherwise. A question you have read stops
 * calling you: you are the one who knows it is there.
 */
export function conversationState(o: {
  active: number;
  last: ConversationLastRun | null;
  lastReadAt: Date | string | null;
}): ConversationState {
  if (o.active > 0) return "working";
  if (!o.last) return "quiet";
  const landed = time(o.last.finishedAt ?? o.last.createdAt);
  if (landed <= time(o.lastReadAt)) return "quiet";
  return o.last.status === "completed" && o.last.needsInput ? "waiting" : "unread";
}

const RANK: Record<ConversationState, number> = { waiting: 0, unread: 1, working: 2, quiet: 3 };

/** What needs you first, then the most recent. Never by creation date. */
export function byAttention<T extends { state: ConversationState; lastActivityAt: Date | string }>(a: T, b: T): number {
  return RANK[a.state] - RANK[b.state] || time(b.lastActivityAt) - time(a.lastActivityAt);
}

/**
 * Marked done in bulk (✓✓): finished, whether read or not — never one that is
 * working or asking you something, even a question you have already read (`asking`).
 */
export function isFinished(state: ConversationState, runs: number, asking = false): boolean {
  return runs > 0 && !asking && (state === "unread" || state === "quiet");
}

/**
 * A conversation's title from its first message: the first line, cut at a
 * word. Hidden prompts (an intro, a teammate's message, a routine) start with
 * "[" and name nothing.
 */
export function titleFrom(prompt: string, max = 60): string | null {
  const line = prompt.trim().split("\n").find((l) => l.trim())?.trim() ?? "";
  if (!line || line.startsWith("[")) return null;
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** `nexus/<slug>-<id tail>`: readable, and unique even for two conversations with the same title. */
export function branchFor(title: string | null, id: string): string {
  const slug = (title ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  const tail = id.slice(-6).toLowerCase();
  return `nexus/${slug ? `${slug}-` : ""}${tail}`;
}

/** The checkout's app keeps its own port; a worktree's gets the first free one from here. */
export const WORKTREE_PORT_BASE = 3001;

export function freePort(used: Iterable<number | null>, base = WORKTREE_PORT_BASE): number {
  const taken = new Set([...used].filter((p): p is number => typeof p === "number"));
  let port = base;
  while (taken.has(port)) port++;
  return port;
}

/** What the conversation is told about where it works, so it does not step on the others. Pure, for tests. */
export function renderWorkplaceNote(o: { branch: string | null; worktree: boolean; port: number | null }): string | null {
  if (!o.worktree) return null;
  return [
    "## Where this conversation works",
    `This is one of several conversations on the project, and they run at the same time. This one works in its own git worktree (the current folder), on branch \`${o.branch}\` — not in the project's main checkout, which another conversation uses. Commit here; never switch branches or touch the main checkout.`,
    "Dependencies are not shared with the checkout: install them here before you build or run (for example `pnpm install`).",
    o.port
      ? `When you start the app, use port ${o.port} (PORT=${o.port} is set for you): the default port belongs to another conversation.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
