// Installing and capturing a work team (spec 43).
//
// Installing is seed data for a team, the way SeedData (spec 29) is seed data
// for a database: it writes bots, their skills and their routines, and then the
// team is gone as a thing to manage — what is left are ordinary bots in /bots,
// grouped only by the `teamId` they carry.
//
// Capturing is the mirror, and it is how good teams come to exist: from a
// workspace that already did the work, not from one imagined in an afternoon.

import { prisma } from "@nexux/db";
import { channelBrief, channelById } from "@/lib/bot-channels";
import { liveChain } from "@/lib/bot-chain";
import { isTeamChat } from "@/lib/bot-groups";
import { hostTimezone, nextRoutineRun } from "@/lib/bot-routine-store";
import {
  applyLimitEdit,
  capturedTeam,
  membershipProblem,
  renameInTeam,
  renderTeam,
  sheetTitle,
  teamPlan,
  teamSlug,
  withoutMember,
  type LimitEdit,
  type MembershipProblem,
  type TeamDef,
} from "@/lib/bot-teams";
import type { TeamFolder } from "@/lib/team-folder";
import { APPROVAL_WINDOW_MS, hasOpenCard, sendRunIds } from "@/lib/bot-approvals";
import { parseMailState } from "@/lib/bot-mail";
import { splitReply } from "@/lib/bot-routines";
import { parseTouchState } from "@/lib/bot-touch";
import { shapeRun } from "@/lib/bot-view";

export { readTeamFolder, type TeamFolder, type TeamSkillFile } from "@/lib/team-folder";

export type InstallResult = {
  teamId: string;
  bots: { id: string; name: string; kind: string }[];
  skillsAdded: string[];
  /** Skills the library already had under that name: the user's own wins. */
  skillsKept: string[];
  routines: number;
  notes: string[];
};

/**
 * Write a team into a workspace. The channel is the person's pick at install
 * time, not the team's: the same team runs on whichever one the company uses.
 */
export async function installTeam(opts: {
  folder: TeamFolder;
  workspaceId: string;
  channelId?: string | null;
  sheetId?: string | null;
  workspaceName?: string;
}): Promise<InstallResult> {
  const { parsed, skills } = opts.folder;
  const plan = teamPlan(parsed.team, { workspaceName: opts.workspaceName });
  const notes: string[] = [];
  if (opts.channelId && !channelById(opts.channelId)) {
    notes.push(`channel "${opts.channelId}" is not one Nexus knows; the bots will ask for one.`);
  }

  const team = await prisma.botTeam.create({
    data: {
      workspaceId: opts.workspaceId,
      name: plan.name,
      tagline: plan.tagline,
      slug: plan.slug,
      channelId: opts.channelId && channelById(opts.channelId) ? opts.channelId : null,
      sheetId: opts.sheetId ?? null,
      def: parsed.team as unknown as object,
      measuredOn: parsed.team.measured_on ?? null,
    },
  });

  // Skills first: a bot's BotSkill rows need them. A name the library already
  // has is left alone — someone's own "venta-en-frio" is not overwritten by a
  // team's copy; it is simply loaded.
  const skillsAdded: string[] = [];
  const skillsKept: string[] = [];
  const skillIds = new Map<string, string>();
  for (const s of skills) {
    const existing = await prisma.skill.findUnique({ where: { name: s.name } });
    if (existing) {
      skillIds.set(s.name, existing.id);
      skillsKept.push(s.name);
      continue;
    }
    const created = await prisma.skill.create({
      data: {
        workspaceId: opts.workspaceId,
        name: s.name,
        description: s.description || null,
        source: "custom",
        body: s.body,
      },
    });
    skillIds.set(s.name, created.id);
    skillsAdded.push(s.name);
  }
  for (const name of plan.skills) {
    if (!skillIds.has(name)) notes.push(`skill "${name}" did not come with the team; load it by hand.`);
  }

  const bots: InstallResult["bots"] = [];
  let routines = 0;
  for (const b of plan.bots) {
    const bot = await prisma.bot.create({
      data: {
        workspaceId: opts.workspaceId,
        teamId: team.id,
        kind: b.botKind,
        name: b.name,
        role: b.role,
        instructions: b.instructions,
        color: b.color,
        shape: b.shape,
      },
    });
    bots.push({ id: bot.id, name: bot.name, kind: bot.kind });
    for (const name of b.skills) {
      const skillId = skillIds.get(name);
      if (skillId) await prisma.botSkill.create({ data: { botId: bot.id, skillId } });
    }
    for (const r of b.routines) {
      const next = nextRoutineRun(r.cron);
      if (!next) {
        notes.push(`routine "${r.name}" has a cron Nexus cannot read (${r.cron}); skipped.`);
        continue;
      }
      await prisma.botRoutine.create({
        data: { botId: bot.id, name: r.name, prompt: r.prompt, cron: r.cron, nextRunAt: next },
      });
      routines++;
    }
  }
  if (routines) notes.push(`Las rutinas corren en tu zona horaria (${hostTimezone()}).`);

  // A browser channel's session is a phone linked to one browser. Two bots on
  // it is not a bug, but it is two scans and two linked devices, which is worth
  // knowing before the first one fails silently.
  const channel = channelById(opts.channelId);
  const withChannel = parsed.team.bots.filter((b) => b.channel);
  if (channel?.caps.browser && withChannel.length > 1) {
    notes.push(
      `${withChannel.map((b) => b.name).join(" y ")} escriben por ${channel.label}: cada uno tiene su propio navegador, así que tendrás que vincular tu teléfono en cada uno.`,
    );
  }

  return { teamId: team.id, bots, skillsAdded, skillsKept, routines, notes };
}

/**
 * The bot a browser channel's sign-in lives in: the one the definition gave the
 * channel to. Only a bot with a computer can hold it — a chat that joined later
 * under the same name (D-136) has no browser to sign in.
 */
function channelBotOf(def: TeamDef | null, bots: { id: string; name: string; kind: string }[]) {
  const named = def?.bots.filter((b) => b.channel)?.map((b) => b.name) ?? [];
  for (const name of named) {
    const live = bots.find((b) => b.name === name && b.kind !== "nexus" && b.kind !== "assistant");
    if (live) return { id: live.id, name: live.name, alone: named.length === 1 };
  }
  return null;
}

/** What the detail sheet shows: read from the live state, stored nowhere else. */
export async function teamDetail(teamId: string) {
  const team = await prisma.botTeam.findUnique({
    where: { id: teamId },
    include: {
      bots: {
        orderBy: { createdAt: "asc" },
        include: { skills: { include: { skill: { select: { name: true } } } }, routines: true },
      },
    },
  });
  if (!team) return null;
  const def = team.def as unknown as TeamDef;
  const channel = channelById(team.channelId);
  return {
    id: team.id,
    name: team.name,
    tagline: team.tagline,
    slug: team.slug,
    measuredOn: team.measuredOn,
    channel: channel ? { id: channel.id, label: channel.label, caps: channel.caps, note: channel.note, url: channel.url ?? null } : null,
    // Who actually holds the session. On a browser channel it is one bot's own
    // Chromium — the phone is linked to that browser — so "where do I sign in?"
    // has a name as its answer, not a settings page.
    channelBot: channelBotOf(def, team.bots),
    sheetId: team.sheetId,
    // With `{workspace}` filled in: the stored definition keeps the placeholder
    // so the team stays portable, but a person reading the sheet wants the name.
    store: def?.store
      ? { ...def.store, name: sheetTitle(def.store.name, await workspaceName(team.workspaceId)) }
      : null,
    limits: {
      sources: def?.sources ?? [],
      channels: def?.channels ?? [],
    },
    chain: liveChain(def?.chain, team.bots.map((b) => b.name)),
    bots: team.bots.map((b) => ({
      id: b.id,
      name: b.name,
      role: b.role,
      kind: b.kind,
      projectId: b.projectId,
      color: b.color,
      shape: b.shape,
      skills: b.skills.map((s) => s.skill.name),
      routines: b.routines.map((r) => ({ id: r.id, name: r.name, cron: r.cron, enabled: r.enabled })),
    })),
  };
}

/**
 * Change one of the numbers the team shares (spec 43). These live in `def` and
 * nowhere else, which is why they are edited here: a bot's own job, its
 * instructions and its routines are edited on the bot, never in two places.
 *
 * The change lands on the team as it is running now, so an export afterwards
 * carries it. The TEAM.md it was installed from is not rewritten: it is someone
 * else's file, and it may not even be on this machine any more.
 */
export async function updateTeamLimits(
  teamId: string,
  edit: LimitEdit,
): Promise<{ ok: boolean; status: number; errors: string[] }> {
  const team = await prisma.botTeam.findUnique({ where: { id: teamId }, select: { def: true } });
  if (!team) return { ok: false, status: 404, errors: ["Team not found"] };

  const members = await prisma.bot.findMany({
    where: { teamId },
    select: { name: true, kind: true, teamId: true, projectId: true },
  });
  const names = members.filter((b) => !isTeamChat(b)).map((b) => b.name);
  const { def, errors } = applyLimitEdit(team.def as unknown as TeamDef, edit, names);
  if (!def) return { ok: false, status: 400, errors };

  await prisma.botTeam.update({ where: { id: teamId }, data: { def: def as unknown as object } });
  return { ok: true, status: 200, errors: [] };
}

/**
 * A workspace's team, back as a TEAM.md. A photo of what is running, never a live
 * document: editing the YAML in place would force a decision about the bots
 * already created, which is the swamp this avoids.
 */
export async function captureTeam(teamId: string): Promise<{ md: string; slug: string; skills: string[] } | null> {
  const team = await prisma.botTeam.findUnique({
    where: { id: teamId },
    include: {
      bots: {
        orderBy: { createdAt: "asc" },
        include: { skills: { include: { skill: { select: { name: true } } } }, routines: true },
      },
    },
  });
  if (!team) return null;
  const captured = capturedTeam(
    {
      name: team.name,
      tagline: team.tagline,
      measuredOn: team.measuredOn,
      // The chats are not part of the file: the team's own is made again on
      // install, and a project's belongs to a project the reader does not have.
      bots: team.bots.filter((b) => b.kind !== "nexus").map((b) => ({
        name: b.name,
        kind: b.kind,
        role: b.role,
        instructions: b.instructions,
        color: b.color,
        shape: b.shape,
        skills: b.skills.map((s) => s.skill.name),
        routines: b.routines.map((r) => ({ name: r.name, cron: r.cron, prompt: r.prompt })),
      })),
    },
    team.def as unknown as TeamDef,
  );
  return {
    md: renderTeam(captured),
    slug: team.slug || teamSlug(team.name),
    skills: [...new Set(captured.team.bots.flatMap((b) => b.skills))],
  };
}

/**
 * The channel a bot writes on, for its system prompt (spec 43). Null for a bot
 * that came from no team, or whose team has no channel picked yet — which is most
 * bots, and which is why the whole section is absent rather than empty.
 */
export async function channelForBot(
  botId: string,
): Promise<{ id: string; label: string; brief: string; cadence?: string } | null> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { kind: true, team: true } });
  // An assistant has no computer and no channel session: it hands text over.
  if (!bot?.team?.channelId || bot.kind === "assistant") return null;
  const channel = channelById(bot.team.channelId);
  if (!channel) return null;
  const def = bot.team.def as unknown as TeamDef;
  const limits = def?.channels?.[0]?.limits;
  const cadence = limits
    ? [
        limits.max_touches ? `Máximo ${limits.max_touches} toques por prospecto` : "",
        limits.per_prospect_per_day ? `${limits.per_prospect_per_day} al día cada uno` : "",
        limits.hours ? `solo entre ${limits.hours}` : "",
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  return {
    id: channel.id,
    label: channel.label,
    brief: channelBrief(channel),
    ...(cadence ? { cadence: `${cadence}. Quien responde sale de la cadencia y pasa a conversación.` } : {}),
  };
}

/** The order its team works in, with the bots it still has (D-130). Null outside a team. */
export async function chainForBot(botId: string): Promise<string[] | null> {
  const bot = await prisma.bot.findUnique({
    where: { id: botId },
    select: { team: { select: { def: true, bots: { select: { name: true } } } } },
  });
  if (!bot?.team) return null;
  return liveChain((bot.team.def as unknown as TeamDef)?.chain, bot.team.bots.map((b) => b.name));
}

/** A bot of a team got a new name: the team's definition points at its bots by name. */
export async function renamedInTeam(teamId: string, from: string, to: string): Promise<void> {
  const team = await prisma.botTeam.findUnique({ where: { id: teamId }, select: { def: true } });
  const def = team?.def as unknown as TeamDef | undefined;
  if (!def?.bots?.some((b) => b.name === from) && !def?.chain?.includes(from)) return;
  await prisma.botTeam.update({ where: { id: teamId }, data: { def: renameInTeam(def, from, to) as unknown as object } });
}

export type MoveResult =
  | { ok: true; teamId: string | null }
  | { ok: false; status: number; error: string; problem?: MembershipProblem };

/** In English, for the API and the logs; the UI says it from `problem.code`. */
function problemText(p: MembershipProblem): string {
  switch (p.code) {
    case "teamChat":
      return "A team's own chat stays with its team.";
    case "setupChat":
      return "This chat has not built a project or a team yet, so it cannot join one.";
    case "otherWorkspace":
      return "That team is in another workspace.";
    case "nameTaken":
      return `${p.team} already has a bot called ${p.name}: rename one of them first.`;
    case "channelOnly":
      return `${p.name} holds ${p.team}'s channel session and no other bot can: the team would be left without its channel.`;
    case "channelShared":
      return `${p.name} holds ${p.team}'s channel session: confirm to move it anyway.`;
  }
}

/**
 * Put a bot in a team, move it to another, or take it out (`teamId: null`),
 * D-136. Only the grouping changes: the bot keeps its computer, its chat and
 * its sign-ins. Leaving takes it out of the old team's work order.
 */
export async function moveBotToTeam(botId: string, teamId: string | null, opts: { confirmed?: boolean } = {}): Promise<MoveResult> {
  const bot = await prisma.bot.findUnique({
    where: { id: botId },
    select: { id: true, name: true, kind: true, teamId: true, projectId: true, workspaceId: true },
  });
  if (!bot) return { ok: false, status: 404, error: "Bot not found" };
  if ((bot.teamId ?? null) === teamId) return { ok: true, teamId };

  const teamWithBots = (id: string) =>
    prisma.botTeam.findUnique({
      where: { id },
      select: { id: true, name: true, workspaceId: true, def: true, bots: { select: { id: true, name: true, kind: true } } },
    });
  const from = bot.teamId ? await teamWithBots(bot.teamId) : null;
  const to = teamId ? await teamWithBots(teamId) : null;
  if (teamId && !to) return { ok: false, status: 404, error: "Team not found" };

  const problem = membershipProblem({
    bot,
    from: from ? { name: from.name, holder: channelBotOf(from.def as unknown as TeamDef, from.bots) } : null,
    to: to ? { id: to.id, name: to.name, workspaceId: to.workspaceId, memberNames: to.bots.map((b) => b.name) } : null,
    confirmed: opts.confirmed,
  });
  if (problem) {
    return { ok: false, status: problem.code === "channelShared" ? 409 : 400, error: problemText(problem), problem };
  }

  await prisma.$transaction([
    prisma.bot.update({ where: { id: bot.id }, data: { teamId } }),
    ...(from
      ? [prisma.botTeam.update({ where: { id: from.id }, data: { def: withoutMember(from.def as unknown as TeamDef, bot.name) as unknown as object } })]
      : []),
  ]);
  return { ok: true, teamId };
}

/**
 * What the bot's channel says about pace: the hours it may write in and the pause
 * it asks for between actions (spec 43). Both are already in the team's own file;
 * `bot-pace.ts` turns them into when each message of a batch goes out. A bot in no
 * team has neither, and falls back to the plain pace.
 */
export async function channelPaceFor(botId: string): Promise<{ hours?: string; pause?: string }> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { team: true } });
  const def = bot?.team?.def as unknown as TeamDef | undefined;
  const limits = def?.channels?.[0]?.limits;
  return {
    ...(limits?.hours ? { hours: limits.hours } : {}),
    ...(limits?.pause_between_actions ? { pause: limits.pause_between_actions } : {}),
  };
}

/** The workspace's name, for `{workspace}` in a store's title. */
export async function workspaceName(workspaceId: string): Promise<string> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
  return ws?.name ?? "Nexus";
}

/**
 * The cards a team's chat shows as waiting for the person (spec 43): its
 * teammates' recent replies that still hold a touch or an email to act on, each
 * with the runs those cards were handed to. Acting on one goes through that
 * teammate's own card routes — the same gate, reached from the team's chat.
 */
export async function teamApprovals(teamId: string, chatBotId: string, now = Date.now()) {
  const runs = await prisma.botRun.findMany({
    where: {
      bot: { teamId, id: { not: chatBotId } },
      status: "completed",
      createdAt: { gte: new Date(now - APPROVAL_WINDOW_MS) },
      OR: [{ result: { contains: "```touch" } }, { result: { contains: "```mail" } }],
    },
    orderBy: { createdAt: "asc" },
    include: { bot: { select: { id: true, name: true, color: true, shape: true } } },
  });
  const states = runs.map((r) => ({ touch: parseTouchState(r.touchState), mail: parseMailState(r.mailState) }));
  const ids = sendRunIds(...states.flatMap((s) => [s.touch, s.mail]));
  const sends = ids.length ? await prisma.botRun.findMany({ where: { id: { in: ids } } }) : [];
  const statusOf = new Map(sends.map((s) => [s.id, s.status]));
  const out = [];
  for (const [i, r] of runs.entries()) {
    const reply = splitReply(r.result);
    const { touch, mail } = states[i]!;
    const open =
      hasOpenCard(reply.touches.length, touch, (id) => statusOf.get(id)) ||
      hasOpenCard(reply.mails.length, mail, (id) => statusOf.get(id));
    if (!open) continue;
    const mine = new Set(sendRunIds(touch, mail));
    const { bot, ...run } = r;
    out.push({ bot, run: shapeRun(run), sendRuns: sends.filter((s) => mine.has(s.id)).map(shapeRun) });
  }
  return out;
}
