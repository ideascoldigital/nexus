import { asObject, optionalInt, optionalString, requiredString } from "../args";
import {
  ToolInputError,
  type InstallTeamInput,
  type ToolDefinition,
  type UpdateTeamInput,
} from "../types";

/**
 * Installing a work team from a conversation (spec 43).
 *
 * A team is seed data: a few bots with a job each, the skills that hold how
 * they do it, where the data lives and what runs on a schedule. It travels as
 * one portable file, but it is *built* by talking — so this tool takes the file
 * as text rather than a path. Asking the user for a folder would be asking them
 * to have one ready, which is exactly what nobody has before they start.
 *
 * The user's yes is the gate, and it belongs before the write: call it with
 * `dryRun` first and show what it answers.
 */

const skillsSchema = {
  type: "array" as const,
  description:
    "The skills the file names, as text. A team that only names its skills hands over nothing, so a skill " +
    "the user already has (or that you wrote with them) travels here.",
  items: {
    type: "object" as const,
    properties: {
      name: { type: "string", description: "Its folder name: lowercase, dashes, as a SKILL.md's own name." },
      body: { type: "string", description: "The whole SKILL.md: front matter plus what it says." },
    },
    required: ["name", "body"],
    additionalProperties: false,
  },
};

function parseSkills(raw: unknown): { name: string; body: string }[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ToolInputError("skills must be an array");
  if (raw.length > 20) throw new ToolInputError("A team carries at most 20 skills");
  return raw.map((entry, i) => {
    const o = asObject(entry);
    const name = requiredString(o, "name");
    const body = requiredString(o, "body");
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) {
      throw new ToolInputError(`skills[${i}].name must be a plain folder name: lowercase letters, digits, - and _`);
    }
    return { name, body };
  });
}

export const installTeam: ToolDefinition<InstallTeamInput> = {
  name: "nexux_install_team",
  description:
    "Install a work team the user agreed to: its bots, their skills and their routines, in one go. " +
    "`md` is a TEAM.md — front matter (name, needs, store, channels, sources, bots with their routines) " +
    "plus a body saying what the team is for — which you write from what the user told you; never ask " +
    "them for a folder or a path. " +
    "Keys outside the format are refused. Each bot: name, role (its job in one line, 200 characters at most), " +
    "instructions (the rules it always follows: who never to write to, which account, what to leave out), skills, " +
    "channel (only the bot that sends: the id of one of `channels`), reviewer, sources, routines (cron, prompt). " +
    "store: kind `sheet`, name, tabs (name, columns). channels: id, approval, limits (per_prospect_per_day, " +
    "max_touches, hours), stop_if. sources: id, kind, limits (new_rows_per_day). " +
    "chain: the bots' names in the order they work, when each one needs what the one before leaves; each " +
    "wakes the next when it finishes, so leave it out for bots that work on their own. " +
    "No bot reads the body: a rule written only there reaches nobody, so put it in each bot's instructions. " +
    "ALWAYS call it with dryRun true first and show the user what it answers (the bots and their jobs, " +
    "the skills, the store, the routines and the limits), then install only after they say yes. " +
    "`channelId` is the user's pick, not the team's: whatsapp-web, telegram-web, simplifybot or gmail. " +
    "Afterwards, tell them which bot holds the channel — they sign in on that bot's screen.",
  scope: "teams:write",
  inputSchema: {
    type: "object",
    properties: {
      md: { type: "string", description: "The whole TEAM.md, front matter included." },
      skills: skillsSchema,
      channelId: {
        type: "string",
        description: "whatsapp-web | telegram-web | simplifybot | gmail. Leave it out if the team needs no channel.",
      },
      sheetId: { type: "string", description: "A spreadsheet the user already has, when the team keeps a store." },
      dryRun: { type: "boolean", description: "Say what it would write and write nothing. Use it first, always." },
    },
    required: ["md"],
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    const md = requiredString(o, "md");
    if (md.length > 100_000) throw new ToolInputError("md is too long for a TEAM.md");
    const channelId = optionalString(o, "channelId");
    const sheetId = optionalString(o, "sheetId");
    return {
      md,
      skills: parseSkills(o.skills),
      ...(channelId ? { channelId } : {}),
      ...(sheetId ? { sheetId } : {}),
      ...(o.dryRun === true ? { dryRun: true } : {}),
    };
  },
  run: (ctx, args) => ctx.installTeam(args),
};

/**
 * Changing a running team by asking for it (D-127).
 *
 * The chat that built a team belongs to it afterwards, which makes it the place
 * people come back to — and "raise it to 80 a day" should not send them looking
 * for a gear. It reaches exactly what the detail sheet reaches, through the same
 * host call, so the breaker's floor and approval's missing switch are enforced
 * once, where they were already enforced, rather than restated here.
 */
export const updateTeam: ToolDefinition<UpdateTeamInput> = {
  name: "nexux_update_team",
  description:
    "Change what a team shares: how many new rows a day it may take, how many touches per prospect and " +
    "per day, the hours it may write in, the pause between one message and the next, how many unanswered messages stop a channel, and the order its " +
    "bots work in. " +
    "In a team's own chat leave `teamId` out and it changes that team. " +
    "Send only the fields the user asked to change, and read back what it answers. " +
    "It cannot change a bot's job, instructions or routines — those are edited on the bot — and it " +
    "cannot turn approval off or lower the breaker past its floor: both are refused.",
  scope: "teams:write",
  inputSchema: {
    type: "object",
    properties: {
      teamId: { type: "string", description: "Leave it out in a team's own chat." },
      newRowsPerDay: { type: "number", description: "New rows a day on the team's source." },
      maxTouches: { type: "number", description: "Touches per prospect, in all." },
      perProspectPerDay: { type: "number", description: "Touches per prospect in one day." },
      hours: {
        type: ["string", "null"],
        description: 'Like "08:00-12:00". null means any time of day.',
      },
      pause: {
        type: ["string", "null"],
        description:
          'The wait between one message and the next, like "5m", "90s" or "3-6m" (a random wait in that range). ' +
          "null spreads them over the channel's hours. Whatever it says, messages go out one every 1 to 30 minutes.",
      },
      stopAfter: { type: "number", description: "Messages in a row with no reply before the channel stops." },
      chain: {
        type: "array",
        items: { type: "string" },
        description: "The bots' names in the order they work, all of them: each wakes the next when it finishes. [] for no order.",
      },
      channelId: { type: "string", description: "Which channel, when the team has more than one." },
      sourceId: { type: "string", description: "Which source, when the team has more than one." },
    },
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    const teamId = optionalString(o, "teamId");
    const channelId = optionalString(o, "channelId");
    const sourceId = optionalString(o, "sourceId");
    // null clears the window; a string is checked by the host, which owns the format.
    const hours = o.hours === null ? null : optionalString(o, "hours");
    const pause = o.pause === null ? null : optionalString(o, "pause");
    if (o.chain !== undefined && !(Array.isArray(o.chain) && o.chain.length <= 20 && o.chain.every((n) => typeof n === "string" && n.trim()))) {
      throw new ToolInputError("chain must be a list of bot names");
    }
    const numbers = {
      newRowsPerDay: optionalInt(o, "newRowsPerDay", { min: 1, max: 100_000 }),
      maxTouches: optionalInt(o, "maxTouches", { min: 1, max: 100 }),
      perProspectPerDay: optionalInt(o, "perProspectPerDay", { min: 1, max: 100 }),
      stopAfter: optionalInt(o, "stopAfter", { min: 1, max: 1000 }),
    };
    const input: UpdateTeamInput = {
      ...(teamId ? { teamId } : {}),
      ...(channelId ? { channelId } : {}),
      ...(sourceId ? { sourceId } : {}),
      ...(hours !== undefined ? { hours } : {}),
      ...(pause !== undefined ? { pause } : {}),
      ...(o.chain !== undefined ? { chain: o.chain as string[] } : {}),
      ...Object.fromEntries(Object.entries(numbers).filter(([, v]) => v !== undefined)),
    };
    // An empty call would read as success and change nothing, which is worse
    // than an error: the user would be told their change was made.
    const changes = Object.keys(input).filter((k) => k !== "teamId" && k !== "channelId" && k !== "sourceId");
    if (changes.length === 0) throw new ToolInputError("Name at least one thing to change");
    return input;
  },
  run: (ctx, args) => ctx.updateTeam(args),
};

export const TEAM_TOOLS = [installTeam, updateTeam];
