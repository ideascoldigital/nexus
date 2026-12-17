import assert from "node:assert/strict";
import fs from "node:fs";
import { after, beforeEach, test } from "node:test";

// Env setup must stay above every other import — the route modules reach
// @nexux/db, whose client is built (and migrated) at module load.
// setActiveWorkspace must be in place before the route modules load: looking at
// a folder resolves `{workspace}` in the store's title, which reads the cookie.
import { testDbDir } from "./workspace-routes.test-setup";
import { prisma } from "@nexux/db";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NextRequest } from "next/server";

import { DELETE as deleteTeam, GET as getTeam, PATCH as patchTeam } from "./teams/[teamId]/route";
import { POST as installRoute } from "./teams/install/route";
import { PUT as putBotTeam } from "./bots/[botId]/team/route";
import { captureTeam } from "@/services/teams";
import { createMcpContext } from "@/lib/mcp-context";

after(async () => {
  await prisma.$disconnect();
  fs.rmSync(testDbDir, { recursive: true, force: true });
});

const def = {
  name: "Ventas",
  tagline: "",
  needs: { channels: ["messaging"], apps: [], optional: [] },
  bots: [{ name: "Mateo", kind: "computer", instructions: "", skills: [], sources: [], routines: [], channel: "messaging" }],
  channels: [
    { id: "messaging", approval: "per_message", limits: { max_touches: 4, per_prospect_per_day: 1, hours: "08:00-12:00" }, stop_if: { replies_in_last: 15, equals: 0 } },
  ],
  sources: [{ id: "maps", kind: "browse", limits: { new_rows_per_day: 60 } }],
  first_tasks: [],
};

let teamId = "";

beforeEach(async () => {
  await prisma.botTeam.deleteMany({});
  const team = await prisma.botTeam.create({
    data: { name: "Ventas", tagline: "", slug: "ventas", channelId: "whatsapp-web", def: def as unknown as object },
  });
  teamId = team.id;
});

const patch = (body: unknown, id = teamId) =>
  patchTeam(new Request("http://localhost/t", { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ teamId: id }),
  });

const read = (id = teamId) => getTeam(new Request("http://localhost/t"), { params: Promise.resolve({ teamId: id }) });

test("saving an edit answers exactly what reading the sheet answers", async () => {
  // They drifted once: `today` was added to the GET alone, so the sheet that
  // had just saved an edit re-rendered against a detail with no counters.
  const before = await (await read()).json();
  const after_ = await (await patch({ channelId: "messaging", stopAfter: 20 })).json();
  assert.deepEqual(Object.keys(after_).sort(), Object.keys(before).sort());
  assert.ok(Array.isArray(after_.today), "the counters travel with it");
});

test("the shared numbers can be changed, and the change is what is read back", async () => {
  const res = await patch({ sourceId: "maps", newRowsPerDay: 120 });
  assert.equal(res.status, 200);

  const after_ = await (await patch({ channelId: "messaging", maxTouches: 6, hours: "09:00-18:00" })).json();
  assert.equal(after_.limits.channels[0].limits.max_touches, 6);
  assert.equal(after_.limits.channels[0].limits.hours, "09:00-18:00");
  assert.equal(after_.limits.sources[0].limits.new_rows_per_day, 120, "the earlier edit is still there");

  const reread = await (await read()).json();
  assert.deepEqual(reread.limits, after_.limits);
});

test("the gate refuses what the sheet does not offer", async () => {
  // Not merely absent from the UI: refused here, where a bot could also ask.
  const off = await patch({ channelId: "messaging", stopAfter: 0 });
  assert.equal(off.status, 400);
  assert.match((await off.json()).error, /cannot be switched off/i);

  const approval = await patch({ approval: "none" });
  assert.equal(approval.status, 400, "approval is not an editable field at all");

  const night = await patch({ channelId: "messaging", hours: "22:00-02:00" });
  assert.equal(night.status, 400);

  const missing = await patch({ channelId: "messaging", maxTouches: 2 }, "nope");
  assert.equal(missing.status, 404);

  const unchanged = await (await read()).json();
  assert.equal(unchanged.limits.channels[0].stop_if.replies_in_last, 15);
  assert.equal(unchanged.limits.channels[0].limits.hours, "08:00-12:00");
});

test("an edit leaves the bots alone: the sheet never writes what a bot owns", async () => {
  const bot = await prisma.bot.create({
    data: { name: "Mateo", role: "Prepara los mensajes", instructions: "Sé breve", teamId },
  });
  await patch({ channelId: "messaging", maxTouches: 7 });
  const after_ = await prisma.bot.findUnique({ where: { id: bot.id } });
  assert.equal(after_?.role, "Prepara los mensajes");
  assert.equal(after_?.instructions, "Sé breve");
});

// ---- Looking at a folder before installing it (spec 43) -------------------------

const TEAM_MD = `---
name: Ventas colegios
tagline: Encuentra colegios y prepara los mensajes
needs:
  channels: [messaging]
  apps: [google-sheets]
store:
  kind: sheet
  name: "Ventas — {workspace}"
  tabs:
    - name: Leads
      columns: [empresa, telefono]
    - name: Toques
      columns: [fecha, lead]
channels:
  - id: messaging
    limits:
      max_touches: 4
      per_prospect_per_day: 1
      hours: "08:00-12:00"
    stop_if:
      replies_in_last: 15
      equals: 0
sources:
  - id: maps
    kind: browse
    limits:
      new_rows_per_day: 60
bots:
  - name: Lucía
    role: Busca colegios
    skills: [lead-research]
    routines:
      - name: Buscar colegios
        cron: "0 9 * * 1-5"
        prompt: Busca veinte colegios
  - name: Ana
    kind: assistant
    role: Revisa el tono
---
Lo que mide este equipo.
`;

async function teamFolder(extra: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "nexux-install-"));
  const files = { "TEAM.md": TEAM_MD, "skills/lead-research/SKILL.md": "---\nname: lead-research\n---\nCómo buscar.\n", ...extra };
  for (const [path, body] of Object.entries(files)) {
    const full = join(dir, path);
    await mkdir(join(full, ".."), { recursive: true });
    await writeFile(full, body);
  }
  return dir;
}

const install = (body: unknown) =>
  installRoute(new Request("http://localhost/i", { method: "POST", body: JSON.stringify(body) }) as NextRequest);

test("looking at a folder says what it would write, and writes nothing", async () => {
  const dir = await teamFolder();
  const before = await prisma.bot.count();
  const res = await install({ dir, dryRun: true });
  assert.equal(res.status, 200);
  const p = await res.json();

  assert.equal(p.team, "Ventas colegios");
  assert.deepEqual(
    p.bots.map((b: { name: string; needsComputer: boolean }) => [b.name, b.needsComputer]),
    [["Lucía", true], ["Ana", false]],
    "an assistant is marked as needing no computer, since that is what it costs",
  );
  assert.deepEqual(p.skills, ["lead-research"]);
  assert.deepEqual(
    p.store,
    { name: "Ventas — Personal", tabs: ["Leads", "Toques"] },
    "the title reads as it will read: `{workspace}` is our placeholder, not something to show them",
  );
  assert.equal(p.routines.length, 1);
  assert.equal(p.routines[0].bot, "Lucía");
  assert.match(p.routines[0].when, /9:00/, "the schedule is readable, not a cron string");
  assert.deepEqual(p.limits, { newRowsPerDay: 60, maxTouches: 4, perProspectPerDay: 1, hours: "08:00-12:00", stopAfter: 15 });
  assert.deepEqual(p.needs.channels, ["messaging"]);

  assert.equal(await prisma.bot.count(), before, "looking is not installing");
  assert.equal(await prisma.botTeam.count(), 1, "and no second team appeared");
});

test("a skill the team names but does not carry is a warning, not a refusal", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nexux-install-"));
  await writeFile(join(dir, "TEAM.md"), TEAM_MD);
  const p = await (await install({ dir, dryRun: true })).json();
  assert.deepEqual(p.skills, [], "it carries none");
  assert.ok(p.warnings.length > 0, "and says so, rather than installing silently");
});

test("a folder with no TEAM.md is refused before anything is read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nexux-install-"));
  const res = await install({ dir, dryRun: true });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /TEAM\.md/);
});

test("the chat that built a team joins it and takes its name (D-127)", async () => {
  const chat = await prisma.bot.create({
    data: {
      workspaceId: process.env.NEXUX_TEST_WORKSPACE!,
      kind: "nexus",
      name: "New team",
      role: "New team",
      color: "#6366f1",
      shape: "hexagon",
    },
  });
  const ctx = createMcpContext({ botId: chat.id });
  const done = (await ctx.installTeam({ md: TEAM_MD, skills: [] })) as { teamId: string; team: string };
  const after = await prisma.bot.findUnique({ where: { id: chat.id } });
  // It was "New team", loose at the top, with its one job done.
  assert.equal(after?.teamId, done.teamId);
  assert.equal(after?.name, done.team);
  await prisma.bot.deleteMany({ where: { teamId: done.teamId } });
});

test("a team built outside a chat leaves no orphan behind", async () => {
  const ctx = createMcpContext({});
  const done = (await ctx.installTeam({ md: TEAM_MD, skills: [] })) as { teamId: string };
  const members = await prisma.bot.findMany({ where: { teamId: done.teamId } });
  assert.ok(members.length > 0);
  assert.ok(members.every((b) => b.kind !== "nexus"), "no chat joined a team it did not build");
  await prisma.bot.deleteMany({ where: { teamId: done.teamId } });
});

test("a team's own chat changes its numbers without naming it, and reads back what stuck", async () => {
  const chat = await prisma.bot.create({
    data: {
      workspaceId: process.env.NEXUX_TEST_WORKSPACE!,
      kind: "nexus",
      name: "New team",
      role: "New team",
      color: "#6366f1",
      shape: "hexagon",
    },
  });
  const ctx = createMcpContext({ botId: chat.id });
  const done = (await ctx.installTeam({ md: TEAM_MD, skills: [] })) as { teamId: string };

  const out = await ctx.updateTeam({ newRowsPerDay: 80 });
  assert.ok(
    out.applied.some((line) => /new rows a day/.test(line) && /80/.test(line)),
    `expected the change read back, got ${JSON.stringify(out.applied)}`,
  );
  const fresh = await prisma.botTeam.findUnique({ where: { id: done.teamId } });
  const def = fresh!.def as { sources?: { limits?: { new_rows_per_day?: number } }[] };
  assert.equal(def.sources?.[0]?.limits?.new_rows_per_day, 80);

  // The same gate the sheet goes through: the breaker moves but has a floor,
  // and asking for it in words does not get past what a click cannot.
  await assert.rejects(() => ctx.updateTeam({ stopAfter: 0 }), /breaker cannot be switched off/i);
  await prisma.bot.deleteMany({ where: { teamId: done.teamId } });
});

test("a chat that looks after one team cannot change another", async () => {
  const chat = await prisma.bot.create({
    data: {
      workspaceId: process.env.NEXUX_TEST_WORKSPACE!,
      kind: "nexus",
      name: "New team",
      role: "New team",
      color: "#6366f1",
      shape: "hexagon",
    },
  });
  const ctx = createMcpContext({ botId: chat.id });
  const mine = (await ctx.installTeam({ md: TEAM_MD, skills: [] })) as { teamId: string };
  const other = (await createMcpContext({}).installTeam({ md: TEAM_MD, skills: [] })) as { teamId: string };

  await assert.rejects(() => ctx.updateTeam({ teamId: other.teamId, maxTouches: 2 }), /cannot change another/i);
  await prisma.bot.deleteMany({ where: { teamId: { in: [mine.teamId, other.teamId] } } });
});

const del = (query = "", id = teamId) =>
  deleteTeam(new Request(`http://localhost/api/teams/${id}${query}`, { method: "DELETE" }), {
    params: Promise.resolve({ teamId: id }),
  });

test("deleting a team leaves its bots behind, ungrouped", async () => {
  const chat = await prisma.bot.create({
    data: {
      workspaceId: process.env.NEXUX_TEST_WORKSPACE!,
      kind: "nexus",
      name: "New team",
      role: "New team",
      color: "#6366f1",
      shape: "hexagon",
    },
  });
  const ctx = createMcpContext({ botId: chat.id });
  const done = (await ctx.installTeam({ md: TEAM_MD, skills: [] })) as { teamId: string };
  const before = await prisma.bot.count({ where: { teamId: done.teamId } });
  assert.ok(before > 0, "the install put bots in the team");

  const out = await (await del("", done.teamId)).json();
  assert.equal(out.botsDeleted, 0);
  assert.equal(await prisma.botTeam.count({ where: { id: done.teamId } }), 0);
  // They are still there, and the grouping they lost took nothing with it.
  assert.equal(await prisma.bot.count({ where: { id: chat.id } }), 1);
  assert.equal((await prisma.bot.findUnique({ where: { id: chat.id } }))!.teamId, null);
  await prisma.bot.delete({ where: { id: chat.id } });
});

test("deleting a team with ?bots=delete takes its bots, its chat included", async () => {
  const chat = await prisma.bot.create({
    data: {
      workspaceId: process.env.NEXUX_TEST_WORKSPACE!,
      kind: "nexus",
      name: "New team",
      role: "New team",
      color: "#6366f1",
      shape: "hexagon",
    },
  });
  const ctx = createMcpContext({ botId: chat.id });
  const done = (await ctx.installTeam({ md: TEAM_MD, skills: [] })) as { teamId: string };
  const members = await prisma.bot.count({ where: { teamId: done.teamId } });

  const out = await (await del("?bots=delete", done.teamId)).json();
  assert.equal(out.botsDeleted, members, "every member of the team went");
  assert.equal(await prisma.botTeam.count({ where: { id: done.teamId } }), 0);
  // The chat that looked after it joined the team on install, so it goes too:
  // leaving it behind is leaving a chat whose whole subject is gone.
  assert.equal(await prisma.bot.count({ where: { id: chat.id } }), 0);
});

test("deleting a team that is already gone is a 404, not a silent ok", async () => {
  const res = await del("?bots=delete", "nope");
  assert.equal(res.status, 404);
});

test("a team whose bots have no job is refused from the chat, dry run included", async () => {
  const ctx = createMcpContext({});
  const md = TEAM_MD.replace("    role: Busca colegios\n", "");
  await assert.rejects(ctx.installTeam({ md, skills: [], dryRun: true }), /no job: Lucía/);
});

test("the team's chat sets the order its bots work in, and reads it back", async () => {
  const chat = await prisma.bot.create({
    data: { workspaceId: process.env.NEXUX_TEST_WORKSPACE!, kind: "nexus", name: "New team" },
  });
  const ctx = createMcpContext({ botId: chat.id });
  const done = (await ctx.installTeam({ md: TEAM_MD, skills: [] })) as { teamId: string };
  const out = await ctx.updateTeam({ chain: ["lucía", "Ana"] });
  assert.deepEqual(out.applied, ["work order: none → Lucía → Ana"]);
  await assert.rejects(() => ctx.updateTeam({ chain: ["Lucía", "Nadie"] }), /no bot "Nadie"/);
  await prisma.bot.deleteMany({ where: { teamId: done.teamId } });
});

// ---- Moving a bot in or out of a team (D-136) ---------------------------------

const move = (botId: string, body: unknown) =>
  putBotTeam(new Request("http://localhost/t", { method: "PUT", body: JSON.stringify(body) }) as unknown as NextRequest, {
    params: Promise.resolve({ botId }),
  });

async function member(data: { name: string; kind?: string; teamId?: string | null; projectId?: string | null }) {
  const team = await prisma.botTeam.findUniqueOrThrow({ where: { id: teamId }, select: { workspaceId: true } });
  return prisma.bot.create({
    data: { workspaceId: team.workspaceId, kind: data.kind ?? "bot", name: data.name, color: "#6366f1", shape: "circle", teamId: data.teamId ?? null, projectId: data.projectId ?? null },
  });
}

test("a loose bot joins a team and leaves it, keeping everything but the grouping", async () => {
  const mateo = await member({ name: "Mateo", teamId });
  const lucia = await member({ name: "Lucia" });
  assert.equal((await move(lucia.id, { teamId })).status, 200);
  assert.equal((await prisma.bot.findUniqueOrThrow({ where: { id: lucia.id } })).teamId, teamId);

  // A bot that joined later goes in the order like one that came with the team.
  assert.equal((await patch({ chain: ["mateo", "lucia"] })).status, 200);
  assert.deepEqual((await (await read()).json()).chain, ["Mateo", "Lucia"]);

  assert.equal((await move(lucia.id, { teamId: null })).status, 200);
  assert.equal((await prisma.bot.findUniqueOrThrow({ where: { id: lucia.id } })).teamId, null);
  // Out of the order too: an order of one bot is no order.
  const team = await prisma.botTeam.findUniqueOrThrow({ where: { id: teamId } });
  assert.equal((team.def as { chain?: string[] }).chain, undefined);
  await prisma.bot.deleteMany({ where: { id: { in: [mateo.id, lucia.id] } } });
});

test("a project's chat joins as a member: in the order, out of the export, never the channel's", async () => {
  const team = await prisma.botTeam.findUniqueOrThrow({ where: { id: teamId }, select: { workspaceId: true } });
  const project = await prisma.project.create({ data: { name: "Obra", workspaceId: team.workspaceId } });
  const chat = await member({ name: "Obra", kind: "nexus", projectId: project.id });
  const scout = await member({ name: "Scout", teamId });
  assert.equal((await move(chat.id, { teamId })).status, 200);
  assert.equal((await patch({ chain: ["Scout", "Obra"] })).status, 200);

  const captured = await captureTeam(teamId);
  assert.ok(captured && !captured.md.includes("name: Obra"), "a project's chat is not part of the file");
  assert.ok(captured!.md.includes("Scout"));

  const detail = await (await read()).json();
  assert.equal(detail.channelBot, null, "Mateo is not in the team, and a chat cannot hold the channel");
  await prisma.bot.deleteMany({ where: { id: { in: [chat.id, scout.id] } } });
  await prisma.project.delete({ where: { id: project.id } });
});

test("a team's own chat stays, and a chat that built nothing cannot join", async () => {
  const lead = await member({ name: "Ventas chat", kind: "nexus", teamId });
  const fresh = await member({ name: "New team", kind: "nexus" });
  const stay = await move(lead.id, { teamId: null });
  assert.equal(stay.status, 400);
  assert.equal((await stay.json()).problem.code, "teamChat");
  assert.equal((await (await move(fresh.id, { teamId })).json()).problem.code, "setupChat");
  await prisma.bot.deleteMany({ where: { id: { in: [lead.id, fresh.id] } } });
});

test("a name the team already has is refused: handoffs find bots by name", async () => {
  const one = await member({ name: "Revisor", teamId });
  const two = await member({ name: "revisor" });
  const r = await move(two.id, { teamId });
  assert.equal(r.status, 400);
  assert.deepEqual((await r.json()).problem, { code: "nameTaken", team: "Ventas", name: "revisor" });
  await prisma.bot.deleteMany({ where: { id: { in: [one.id, two.id] } } });
});

test("the only bot holding the channel cannot leave: the team would lose it", async () => {
  const mateo = await member({ name: "Mateo", teamId });
  const r = await move(mateo.id, { teamId: null });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).problem.code, "channelOnly");
  assert.equal((await prisma.bot.findUniqueOrThrow({ where: { id: mateo.id } })).teamId, teamId);
  await prisma.bot.delete({ where: { id: mateo.id } });
});
