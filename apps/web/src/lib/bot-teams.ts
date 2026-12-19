// A work team (spec 43): a team, a channel, a store and what runs on a schedule,
// as ONE portable file. A team that only names its skills hands over nothing, so
// the file travels in a folder next to them:
//
//   ventas-colegios/
//     TEAM.md                        <- this file: front matter + the README body
//     skills/venta-en-frio/SKILL.md
//
// TEAM.md, not team.yaml: skills are already `SKILL.md` + front matter read with
// gray-matter, so a team is the same shape with the same parser, and its body is
// the README nobody then has to keep in a second file.
//
// Pure and client-safe: the install service, the capture service and the UI all
// read teams through here.

import matter from "gray-matter";
import { parseFrontmatter } from "@/lib/frontmatter";
import { z } from "zod";

import { parseHours, parsePause } from "@/lib/bot-budget";
import { liveChain } from "@/lib/bot-chain";
import { BOT_COLORS, BOT_SHAPES } from "@/lib/bot-shapes";

/** `computer`: spec 31's bot, its own container and browser. `assistant`: spec 39's shape — no Docker, answers at once. */
export const TEAM_BOT_KINDS = ["computer", "assistant"] as const;
export type TeamBotKind = (typeof TEAM_BOT_KINDS)[number];

const cron = z
  .string()
  .trim()
  .regex(/^(\S+\s+){4}\S+$/, "cron must have five fields");

// Strict all the way down: a key the format does not have is refused, not
// dropped. A chat once wrote every bot's work under `job`, the parser ignored
// it, and five bots were installed with no role (D-129).
const routine = z.strictObject({
  name: z.string().trim().max(80).optional(),
  cron,
  prompt: z.string().trim().min(1).max(4000),
});

const bot = z.strictObject({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(TEAM_BOT_KINDS).default("computer"),
  role: z.string().trim().max(200).optional(),
  instructions: z.string().max(20_000).default(""),
  skills: z.array(z.string().trim().min(1).max(80)).default([]),
  /** The id of one of the team's `channels` entries; an assistant never has one. */
  channel: z.string().trim().max(40).optional(),
  /** The name of another bot in this team that reviews what this one writes. */
  reviewer: z.string().trim().max(60).optional(),
  sources: z.array(z.string().trim().max(40)).default([]),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  shape: z.string().trim().max(20).optional(),
  routines: z.array(routine).default([]),
});

const limits = z
  .strictObject({
    new_rows_per_day: z.number().int().positive().max(100_000).optional(),
    searches_per_hour: z.number().int().positive().max(10_000).optional(),
    result_pages_per_search: z.number().int().positive().max(100).optional(),
    pause_between_actions: z.string().trim().max(20).optional(),
    per_prospect_per_day: z.number().int().positive().max(100).optional(),
    max_touches: z.number().int().positive().max(50).optional(),
    hours: z.string().trim().max(40).optional(),
    on_challenge: z.enum(["stop_and_tell", "retry"]).optional(),
  })
  .default({});

const channel = z.strictObject({
  id: z.string().trim().min(1).max(40),
  /** Anything that reaches a real person is per_message; see approvalFor(). */
  approval: z.enum(["per_message", "none"]).default("per_message"),
  limits,
  stop_if: z
    .strictObject({ replies_in_last: z.number().int().positive().max(500), equals: z.number().int().min(0).max(10) })
    .optional(),
});

const source = z.strictObject({
  id: z.string().trim().min(1).max(40),
  kind: z.enum(["browse", "api"]).default("browse"),
  prefer_if_available: z.string().trim().max(40).optional(),
  needs: z.string().trim().max(60).optional(),
  limits,
});

const store = z.strictObject({
  kind: z.literal("sheet"),
  name: z.string().trim().min(1).max(120),
  tabs: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(60),
        columns: z.array(z.string().trim().min(1).max(60)).min(1).max(40),
      }),
    )
    .min(1)
    .max(10),
});

export const teamSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  tagline: z.string().trim().max(200).default(""),
  needs: z
    .strictObject({
      channels: z.array(z.string().trim().max(40)).default([]),
      apps: z.array(z.string().trim().max(40)).default([]),
      optional: z.array(z.string().trim().max(40)).default([]),
    })
    .default({ channels: [], apps: [], optional: [] }),
  store: store.nullish(),
  bots: z.array(bot).min(1).max(20),
  /** The order they work in, by name: each one wakes the next (bot-chain.ts). */
  chain: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  channels: z.array(channel).default([]),
  sources: z.array(source).default([]),
  first_tasks: z.array(z.string().trim().min(1).max(200)).max(6).default([]),
  /** Where the numbers in the README came from; a channel change invalidates them. */
  measured_on: z.string().trim().max(200).optional(),
});

export type TeamDef = z.infer<typeof teamSchema>;
export type TeamBotDef = z.infer<typeof bot>;
export type TeamChannelDef = z.infer<typeof channel>;
export type TeamSourceDef = z.infer<typeof source>;
export type TeamLimits = z.infer<typeof limits>;

export type ParsedTeam = { team: TeamDef; readme: string };

/** A folder name for a team: one safe path segment, as bot skills require of theirs. */
export function teamSlug(name: string): string {
  const s = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return s || "team";
}

/** Parse a TEAM.md. Returns the errors instead of throwing: the UI lists them. */
export function parseTeam(md: string): { parsed: ParsedTeam | null; errors: string[] } {
  let data: unknown;
  let readme = "";
  try {
    const file = parseFrontmatter(md);
    data = file.data;
    readme = file.content.trim();
  } catch (e) {
    return { parsed: null, errors: [`front matter: ${(e as Error).message}`] };
  }
  const r = teamSchema.safeParse(data);
  if (!r.success) {
    return { parsed: null, errors: r.error.issues.map((i) => `${i.path.join(".") || "team"}: ${i.message}`) };
  }
  const errors = checkRefs(r.data);
  return errors.length ? { parsed: null, errors } : { parsed: { team: r.data, readme }, errors: [] };
}

/** What zod can't see: a bot pointing at a channel, reviewer or source that isn't there. */
export function checkRefs(team: TeamDef): string[] {
  const errors: string[] = [];
  const names = new Set(team.bots.map((b) => b.name));
  const channels = new Set(team.channels.map((c) => c.id));
  const sources = new Set(team.sources.map((s) => s.id));
  if (names.size !== team.bots.length) errors.push("bots: two bots share a name");
  for (const b of team.bots) {
    if (b.channel && !channels.has(b.channel)) errors.push(`bots.${b.name}: no channel "${b.channel}"`);
    if (b.reviewer && !names.has(b.reviewer)) errors.push(`bots.${b.name}: no bot "${b.reviewer}" to review`);
    if (b.reviewer === b.name) errors.push(`bots.${b.name}: reviews itself`);
    for (const s of b.sources) if (!sources.has(s)) errors.push(`bots.${b.name}: no source "${s}"`);
    // An assistant has no computer, so it has no browser and no channel session
    // of its own: it hands text over for a person to send (spec 43, Approval).
    if (b.kind === "assistant" && b.channel) errors.push(`bots.${b.name}: an assistant has no channel`);
  }
  return [...errors, ...chainErrors(team)];
}

function chainErrors(team: TeamDef, names = team.bots.map((b) => b.name)): string[] {
  const chain = team.chain ?? [];
  const errors = chain.filter((n) => !names.includes(n)).map((n) => `chain: no bot "${n}" (there are ${names.join(", ")})`);
  if (new Set(chain).size !== chain.length) errors.push("chain: a bot appears twice");
  if (chain.length === 1) errors.push("chain: it takes two bots or more");
  return errors;
}

/** The definition after a bot of the team was renamed: whoever points at it by name still does. */
export function renameInTeam(def: TeamDef, from: string, to: string): TeamDef {
  const name = (n: string) => (n === from ? to : n);
  return {
    ...def,
    bots: def.bots.map((b) => ({ ...b, name: name(b.name), ...(b.reviewer ? { reviewer: name(b.reviewer) } : {}) })),
    ...(def.chain ? { chain: def.chain.map(name) } : {}),
  };
}

/** Back to a TEAM.md, for export and for "save this workspace as a team". */
export function renderTeam(parsed: ParsedTeam): string {
  const { team, readme } = parsed;
  const clean = JSON.parse(JSON.stringify(team, (_, v) => (v === undefined ? undefined : v))) as Record<string, unknown>;
  return matter.stringify(readme ? `${readme}\n` : "", clean);
}

/** The apps and channels still to connect before every bot can work. */
export function missingNeeds(team: TeamDef, have: { apps?: string[]; channels?: string[] } = {}) {
  const apps = new Set(have.apps ?? []);
  const channels = new Set(have.channels ?? []);
  return {
    apps: team.needs.apps.filter((a) => !apps.has(a)),
    channels: team.needs.channels.filter((c) => !channels.has(c)),
    optional: team.needs.optional.filter((a) => !apps.has(a)),
  };
}

/** Approval for one of the team's channels, with the rule a team cannot override. */
export function approvalFor(
  team: TeamDef,
  channelId: string,
  opts: { identityIsUsers?: boolean } = {},
): "per_message" | "none" {
  const c = team.channels.find((x) => x.id === channelId);
  // On a channel that goes out as the user (their own number, account or
  // mailbox) approval is not a setting: the team does not get to turn it off.
  if (opts.identityIsUsers) return "per_message";
  return c?.approval ?? "per_message";
}

// ---- What installing one writes ------------------------------------------------

export type PlannedRoutine = { name: string; cron: string; prompt: string };

export type PlannedBot = {
  name: string;
  /** The Bot.kind column: a team's assistant runs the Nexus shape, with no computer. */
  botKind: "bot" | "assistant";
  role: string | null;
  instructions: string;
  color: string;
  shape: string;
  skills: string[];
  routines: PlannedRoutine[];
};

export type TeamPlan = {
  name: string;
  slug: string;
  tagline: string;
  /** Null when the team wants no spreadsheet. */
  sheetTitle: string | null;
  bots: PlannedBot[];
  /** Every skill the team's bots ask for, each once. */
  skills: string[];
};

/** `Ventas — {workspace}` with the workspace's name put in. */
export function sheetTitle(name: string, workspaceName: string): string {
  return name.replace(/\{workspace\}/g, workspaceName).trim();
}

/**
 * Exactly what a team creates, worked out before anything is written. A bot that
 * names no colour or shape gets one from its position, so a team looks the same
 * wherever it is installed instead of random on each machine.
 */
export function teamPlan(team: TeamDef, opts: { workspaceName?: string } = {}): TeamPlan {
  const bots = team.bots.map((b, i) => ({
    name: b.name,
    botKind: b.kind === "assistant" ? ("assistant" as const) : ("bot" as const),
    role: b.role ?? null,
    instructions: b.instructions,
    color: b.color ?? BOT_COLORS[(i + 5) % BOT_COLORS.length]!,
    shape: b.shape && (BOT_SHAPES as readonly string[]).includes(b.shape) ? b.shape : BOT_SHAPES[i % BOT_SHAPES.length]!,
    skills: [...new Set(b.skills)],
    routines: b.routines.map((r, j) => ({
      name: r.name ?? `${b.name} ${j + 1}`,
      cron: r.cron,
      prompt: r.prompt,
    })),
  }));
  return {
    name: team.name,
    slug: teamSlug(team.name),
    tagline: team.tagline,
    sheetTitle: team.store ? sheetTitle(team.store.name, opts.workspaceName ?? "Nexus") : null,
    bots,
    skills: [...new Set(team.bots.flatMap((b) => b.skills))],
  };
}

// ---- What capturing one writes back --------------------------------------------

export type CapturedBot = {
  name: string;
  /** Bot.kind as stored: "assistant" or anything else (a bot with a computer). */
  kind: string;
  role: string | null;
  instructions: string;
  color: string;
  shape: string;
  skills: string[];
  routines: { name: string; cron: string; prompt: string }[];
};

/**
 * A running team back as a team. The bots are the truth — a person renamed them,
 * rewrote their instructions, added a routine — so the stored definition only
 * fills in what a bot does not carry: its sources, its channel, its reviewer.
 */
export function capturedTeam(
  live: { name: string; tagline: string; measuredOn?: string | null; bots: CapturedBot[] },
  stored: Partial<TeamDef> | null | undefined,
): ParsedTeam {
  const was = (name: string) => stored?.bots?.find((b) => b.name === name);
  const chain = liveChain(stored?.chain, live.bots.map((b) => b.name));
  const team: TeamDef = {
    name: live.name,
    tagline: live.tagline,
    needs: stored?.needs ?? { channels: [], apps: [], optional: [] },
    ...(stored?.store ? { store: stored.store } : {}),
    channels: stored?.channels ?? [],
    sources: stored?.sources ?? [],
    first_tasks: stored?.first_tasks ?? [],
    ...(chain.length ? { chain } : {}),
    ...(live.measuredOn ? { measured_on: live.measuredOn } : {}),
    bots: live.bots.map((b) => {
      const kind = b.kind === "assistant" ? ("assistant" as const) : ("computer" as const);
      const old = was(b.name);
      return {
        name: b.name,
        kind,
        ...(b.role ? { role: b.role } : {}),
        instructions: b.instructions,
        skills: b.skills,
        // An assistant has no channel, so a bot turned into one drops it
        // instead of exporting a team that will not parse.
        ...(old?.channel && kind === "computer" ? { channel: old.channel } : {}),
        ...(old?.reviewer && live.bots.some((x) => x.name === old.reviewer) ? { reviewer: old.reviewer } : {}),
        sources: old?.sources ?? [],
        color: b.color,
        shape: b.shape,
        routines: b.routines.map((r) => ({ name: r.name, cron: r.cron, prompt: r.prompt })),
      };
    }),
  };
  const readme = [`# ${live.name}`, "", live.tagline, "", live.measuredOn ? `Medido en: ${live.measuredOn}. Si cambias de canal, vuelve a medir.` : ""]
    .join("\n")
    .trim();
  return { team, readme };
}

// ---- Moving a bot in or out of a team (D-136) ---------------------------------

/** Why a bot cannot move, as a code the UI says in its own language, with what it needs to say it. */
export type MembershipProblem =
  | { code: "teamChat" }
  | { code: "setupChat" }
  | { code: "otherWorkspace" }
  | { code: "nameTaken"; team: string; name: string }
  | { code: "channelOnly"; team: string; name: string }
  | { code: "channelShared"; team: string; name: string };

type Member = { id: string; name: string; kind: string; teamId: string | null; projectId: string | null; workspaceId: string };

/**
 * Whether `bot` may leave its team for `to` (null: no team). `holder` is who
 * holds the current team's channel session. "channelShared" is not a refusal:
 * another bot can carry the channel, but the person should say so (`confirmed`).
 */
export function membershipProblem(o: {
  bot: Member;
  from: { name: string; holder: { id: string; alone: boolean } | null } | null;
  to: { id: string; name: string; workspaceId: string; memberNames: string[] } | null;
  confirmed?: boolean;
}): MembershipProblem | null {
  const { bot, from, to } = o;
  // The team's chat is the team; a chat that built nothing yet would become one by joining.
  if (bot.kind === "nexus" && bot.teamId && !bot.projectId) return { code: "teamChat" };
  if (bot.kind === "nexus" && !bot.projectId) return { code: "setupChat" };
  if (to && to.workspaceId !== bot.workspaceId) return { code: "otherWorkspace" };
  if (to && to.memberNames.some((n) => n.toLowerCase() === bot.name.toLowerCase())) {
    return { code: "nameTaken", team: to.name, name: bot.name };
  }
  if (from && from.holder?.id === bot.id) {
    if (from.holder.alone) return { code: "channelOnly", team: from.name, name: bot.name };
    if (!o.confirmed) return { code: "channelShared", team: from.name, name: bot.name };
  }
  return null;
}

/** The definition once `name` left the team: out of the order, which needs two to mean anything. */
export function withoutMember(def: TeamDef, name: string): TeamDef {
  if (!def.chain?.includes(name)) return def;
  const { chain, ...rest } = def;
  const left = chain.filter((n) => n !== name);
  return left.length > 1 ? { ...rest, chain: left } : rest;
}

// ---- Changing the shared numbers ---------------------------------------------

/**
 * The breaker exists because WhatsApp bans on reports, not on volume, and the
 * number that burns is the person's own. It can be made looser or stricter; it
 * cannot be switched off, which is the one setting whose cost is invisible
 * until the account is gone.
 */
export const BREAKER_MIN_MESSAGES = 3;

/**
 * What the detail sheet lets a person change. Only numbers that live nowhere
 * else: a bot's role, its instructions and its routines are edited on the bot,
 * so this is never a second copy of them. `hours: null` clears the window.
 */
export type LimitEdit = {
  channelId?: string;
  sourceId?: string;
  newRowsPerDay?: number;
  maxTouches?: number;
  perProspectPerDay?: number;
  hours?: string | null;
  /** The wait between one message and the next ("5m", "90s", "3-6m"); null drops it and the window paces them. */
  pause?: string | null;
  stopAfter?: number;
  /** The order the bots work in, by name; empty for none. */
  chain?: string[];
};

/** The longest wait between messages a channel may declare; a batch is clamped further (bot-pace.ts). */
export const PAUSE_MAX_MS = 2 * 60 * 60_000;

/**
 * Apply one edit to a team's definition. Pure: returns the next definition, or
 * the reasons it was refused, in the language the sheet shows them in. The
 * result is re-parsed, so the ranges are the ones the format already declares
 * rather than a second set that could drift from them.
 */
/**
 * `members` are the team's bots as they are now, by name: a bot that joined
 * after the install (D-136) can go in the order too. Without it, the bots the
 * definition was installed with.
 */
export function applyLimitEdit(
  def: TeamDef,
  edit: LimitEdit,
  members?: string[],
): { def: TeamDef | null; errors: string[] } {
  const errors: string[] = [];
  const next = structuredClone(def) as TeamDef;

  const touchesSource = edit.newRowsPerDay !== undefined;
  const touchesChannel =
    edit.maxTouches !== undefined ||
    edit.perProspectPerDay !== undefined ||
    edit.hours !== undefined ||
    edit.pause !== undefined ||
    edit.stopAfter !== undefined;

  /** A number the sheet offers: whole and at least one. Its ceiling is the format's. */
  const count = (v: number, what: string, max: number): number | null => {
    if (!Number.isInteger(v) || v < 1) {
      errors.push(`${what} must be a whole number, 1 or more`);
      return null;
    }
    if (v > max) {
      errors.push(`${what}: ${max} is the most`);
      return null;
    }
    return v;
  };

  if (touchesSource) {
    const s = edit.sourceId ? next.sources.find((x) => x.id === edit.sourceId) : next.sources[0];
    if (!s) errors.push("This team has no source to cap");
    else {
      const v = count(edit.newRowsPerDay!, "New rows a day", 100_000);
      if (v !== null) s.limits.new_rows_per_day = v;
    }
  }

  if (touchesChannel) {
    const c = edit.channelId ? next.channels.find((x) => x.id === edit.channelId) : next.channels[0];
    if (!c) {
      errors.push("This team has no channel to pace");
    } else {
      if (edit.maxTouches !== undefined) {
        const v = count(edit.maxTouches, "Touches in all", 50);
        if (v !== null) c.limits.max_touches = v;
      }
      if (edit.perProspectPerDay !== undefined) {
        const v = count(edit.perProspectPerDay, "Touches a day", 100);
        if (v !== null) c.limits.per_prospect_per_day = v;
      }
      if (edit.hours !== undefined) {
        if (edit.hours === null || edit.hours.trim() === "") delete c.limits.hours;
        else if (!parseHours(edit.hours)) errors.push("The window reads like 08:00-12:00, and has to end the same day");
        else c.limits.hours = edit.hours.trim();
      }
      if (edit.pause !== undefined) {
        const text = edit.pause?.replace(/\s+/g, "") ?? "";
        const p = text ? parsePause(text) : null;
        if (!text) delete c.limits.pause_between_actions;
        else if (!p) errors.push("The pause reads like 5m, 90s or 3-6m");
        else if (p.maxMs > PAUSE_MAX_MS) errors.push("The pause: 2 hours is the most");
        else c.limits.pause_between_actions = text;
      }
      if (edit.stopAfter !== undefined) {
        if (!Number.isInteger(edit.stopAfter) || edit.stopAfter < BREAKER_MIN_MESSAGES) {
          errors.push(`The breaker cannot be switched off: leave it at ${BREAKER_MIN_MESSAGES} messages or more`);
        } else if (edit.stopAfter > 500) {
          errors.push("The breaker: 500 messages is the most");
        } else {
          c.stop_if = { replies_in_last: edit.stopAfter, equals: c.stop_if?.equals ?? 0 };
        }
      }
    }
  }

  if (edit.chain) {
    // As the user says them: "revisor" is Revisor.
    const names = members ?? next.bots.map((b) => b.name);
    const named = (n: string) => names.find((m) => m.toLowerCase() === n.trim().toLowerCase()) ?? n.trim();
    if (edit.chain.length) next.chain = edit.chain.map(named);
    else delete next.chain;
    errors.push(...chainErrors(next, names));
  }

  if (errors.length) return { def: null, errors };

  const r = teamSchema.safeParse(next);
  if (!r.success) return { def: null, errors: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  return { def: r.data, errors: [] };
}
