// Grouping the inbox by team (spec 43). A team is the only thing that groups
// bots: `Bot.teamId`, written at install or capture, or when a bot is moved in
// or out of a team (D-136). Nobody creates or names a group, and there is no
// group to delete when a team is done — the bots are.
//
// So the grouping is derived, and it stays invisible until it earns its place:
// headings appear only when there are at least TWO groups to show. The rule is
// on the number of groups, not of bots, because a workspace gains bots daily
// and a list must not reorder itself because a fifth one was created.
//
// Pure and client-safe.

export type HasSet = { teamId?: string | null; kind?: string; projectId?: string | null };

export type BotSection<T> = {
  /** null for the bots that belong to no team. */
  teamId: string | null;
  /** The team's name, or null: "Sin team" is a label for an absence, so it has none. */
  label: string | null;
  bots: T[];
};

export type GroupedBots<T> =
  | { grouped: false; bots: T[] }
  | { grouped: true; sections: BotSection<T>[] };

/** How many groups the list would have: one per team in it, plus one for the loose bots. */
export function groupCount(bots: readonly HasSet[]): number {
  const teams = new Set<string>();
  let loose = 0;
  for (const b of bots) {
    if (b.teamId) teams.add(b.teamId);
    else loose++;
  }
  return teams.size + (loose > 0 ? 1 : 0);
}

/**
 * The inbox's shape. `setNames` names the teams; a team with no name still
 * groups, under its id, rather than silently merging with another.
 *
 * Order: the loose bots first, with no heading, then each team in the order its
 * first bot appears — the caller has already sorted by recency, so the team that
 * just did something stays near the top. Inside a team its own chat comes first,
 * whatever moved last: it is the one you talk to about the team, and a row that
 * changes place with every routine is not found twice in the same spot.
 */
export function groupBots<T extends HasSet>(
  bots: readonly T[],
  setNames: ReadonlyMap<string, string> = new Map(),
): GroupedBots<T> {
  if (groupCount(bots) < 2) return { grouped: false, bots: leadFirst(bots) };

  const loose: T[] = [];
  const bySet = new Map<string, T[]>();
  for (const b of bots) {
    if (!b.teamId) loose.push(b);
    else {
      const list = bySet.get(b.teamId);
      if (list) list.push(b);
      else bySet.set(b.teamId, [b]);
    }
  }

  const sections: BotSection<T>[] = [];
  if (loose.length) sections.push({ teamId: null, label: null, bots: loose });
  for (const [teamId, list] of bySet) {
    sections.push({ teamId, label: setNames.get(teamId) ?? teamId, bots: leadFirst(list) });
  }
  return { grouped: true, sections };
}

/**
 * The viewer's own order of the teams, by id (per-viewer, browser storage).
 *
 * The loose bots stay first — they are the ones with no heading, and a list
 * that can hide its own ungrouped bots behind a team would lose them. Teams the
 * viewer has never dragged keep the derived order, after the ones it has: an
 * order given by hand is a decision, and a team installed this morning does not
 * get to push it around.
 */
export function orderTeams<T>(sections: BotSection<T>[], order: readonly string[]): BotSection<T>[] {
  const rank = new Map(order.map((id, i) => [id, i] as const));
  const loose = sections.filter((s) => s.teamId === null);
  const placed = sections
    .filter((s) => s.teamId !== null && rank.has(s.teamId))
    .sort((a, b) => rank.get(a.teamId!)! - rank.get(b.teamId!)!);
  const rest = sections.filter((s) => s.teamId !== null && !rank.has(s.teamId));
  return [...loose, ...placed, ...rest];
}

/**
 * Dragging `fromId` onto `toId`. `ids` is the order as it reads on screen, so
 * the answer is a complete order and the next drag starts from what was seen.
 *
 * The drop lands past the target when dragging down and before it when dragging
 * up — always on the side the pointer came from, which is where the gap looked
 * like it was. Inserting at the target's index both ways reads as a drag that
 * fell one place short.
 */
export function moveTeam(ids: readonly string[], fromId: string, toId: string): string[] {
  if (fromId === toId) return [...ids];
  const down = ids.indexOf(fromId) < ids.indexOf(toId);
  const next = ids.filter((id) => id !== fromId);
  const at = next.indexOf(toId);
  if (at < 0) return [...next, fromId];
  next.splice(down ? at + 1 : at, 0, fromId);
  return next;
}

type ChatShape = { kind: string; teamId?: string | null; projectId?: string | null };

/**
 * The chat that looks after a team (D-127): a Nexus chat in a team that is not a
 * project's. A project's chat can be a member of a team too (D-136), so being a
 * Nexus chat with a team is not enough to be the team's own.
 */
export function isTeamChat(b: ChatShape): boolean {
  return b.kind === "nexus" && Boolean(b.teamId) && !b.projectId;
}

/** The team's own chat first, the rest in the order they came. */
export function leadFirst<T extends HasSet>(bots: readonly T[]): T[] {
  const lead = (b: T) => isTeamChat({ kind: b.kind ?? "", teamId: b.teamId, projectId: b.projectId });
  return [...bots.filter(lead), ...bots.filter((b) => !lead(b))];
}

/**
 * Deactivated bots apart from the rest: they are kept, not shown among the
 * ones at work, and never decide how the inbox groups.
 */
export function splitDisabled<T extends { disabledAt?: unknown }>(bots: readonly T[]): { active: T[]; disabled: T[] } {
  return { active: bots.filter((b) => !b.disabledAt), disabled: bots.filter((b) => b.disabledAt) };
}

/** A project's chat (spec 39). */
export function isProjectChat(b: ChatShape): boolean {
  return b.kind === "nexus" && Boolean(b.projectId);
}

/** A "New project" / "New team" chat that has not built its thing yet: it belongs to nothing so far. */
export function isSetupChat(b: ChatShape): boolean {
  return b.kind === "nexus" && !b.projectId && !b.teamId;
}
