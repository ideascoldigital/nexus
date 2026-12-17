import assert from "node:assert/strict";
import test from "node:test";

import {
  applyLimitEdit,
  approvalFor,
  capturedTeam,
  checkRefs,
  membershipProblem,
  missingNeeds,
  parseTeam,
  renameInTeam,
  renderTeam,
  sheetTitle,
  teamPlan,
  teamSlug,
  withoutMember,
  type TeamDef,
} from "./bot-teams";

const TEAM = `---
name: Ventas
tagline: Encuentra clientes y les escribe
needs:
  channels: [messaging]
  apps: [google-sheets]
  optional: [brave-search]
store:
  kind: sheet
  name: "Ventas — {workspace}"
  tabs:
    - name: Leads
      columns: [empresa, telefono, estado]
    - name: Toques
      columns: [fecha, lead, canal]
channels:
  - id: messaging
    limits:
      per_prospect_per_day: 1
      max_touches: 4
      hours: "08:00-12:00"
    stop_if:
      replies_in_last: 15
      equals: 0
sources:
  - id: maps
    kind: browse
    prefer_if_available: places_api
    limits:
      new_rows_per_day: 60
bots:
  - name: Lucía
    role: Busca clientes potenciales
    sources: [maps]
    routines:
      - cron: "0 9 * * 1-5"
        prompt: Busca leads nuevos
  - name: Mateo
    channel: messaging
    reviewer: Ana
    skills: [venta-en-frio]
    instructions: No envías nada por tu cuenta.
  - name: Ana
    kind: assistant
    skills: [editor-anti-ia]
first_tasks:
  - "Busca 20 colegios en Medellín"
measured_on: WhatsApp Web, número propio
---

Mide 7 de 9 respuestas en WhatsApp Web. Por correo, 0 de 15.
`;

test("a team parses into bots, channels, sources and its README", () => {
  const { parsed, errors } = parseTeam(TEAM);
  assert.deepEqual(errors, []);
  assert.ok(parsed);
  const { team, readme } = parsed;
  assert.equal(team.name, "Ventas");
  assert.equal(team.bots.length, 3);
  assert.equal(team.bots[0]!.kind, "computer", "kind defaults to computer");
  assert.equal(team.bots[2]!.kind, "assistant");
  assert.equal(team.bots[0]!.routines[0]!.cron, "0 9 * * 1-5");
  assert.equal(team.channels[0]!.approval, "per_message", "approval defaults to per_message");
  assert.equal(team.channels[0]!.stop_if?.replies_in_last, 15);
  assert.equal(team.sources[0]!.limits.new_rows_per_day, 60);
  assert.equal(team.store?.tabs[1]!.name, "Toques");
  assert.match(readme, /^Mide 7 de 9/);
});

test("a bot pointing at a channel, reviewer or source that is not there is refused", () => {
  const { parsed, errors } = parseTeam(TEAM.replace("channel: messaging", "channel: whatsapp"));
  assert.equal(parsed, null);
  assert.deepEqual(errors, ['bots.Mateo: no channel "whatsapp"']);

  assert.deepEqual(parseTeam(TEAM.replace("reviewer: Ana", "reviewer: Nadie")).errors, [
    'bots.Mateo: no bot "Nadie" to review',
  ]);
  assert.deepEqual(parseTeam(TEAM.replace("sources: [maps]", "sources: [osm]")).errors, [
    'bots.Lucía: no source "osm"',
  ]);
});

test("a key the format does not have is refused, not dropped", () => {
  const { parsed, errors } = parseTeam(TEAM.replace("role: Busca clientes potenciales", "job: Busca clientes potenciales"));
  assert.equal(parsed, null);
  assert.match(errors.join("\n"), /bots\.0: .*job/);
  assert.match(parseTeam(TEAM.replace("new_rows_per_day", "newRowsPerDay")).errors.join("\n"), /sources\.0\.limits: .*newRowsPerDay/);
});

const CHAINED = TEAM.replace("first_tasks:", "chain: [Lucía, Mateo]\nfirst_tasks:");

test("a chain names bots of the team, each once, and survives an export", () => {
  const { parsed, errors } = parseTeam(CHAINED);
  assert.deepEqual(errors, []);
  assert.deepEqual(parseTeam(renderTeam(parsed!)).parsed!.team.chain, ["Lucía", "Mateo"]);
  assert.match(parseTeam(CHAINED.replace("[Lucía, Mateo]", "[Lucía, Nadie]")).errors[0]!, /chain: no bot "Nadie"/);
  assert.match(parseTeam(CHAINED.replace("[Lucía, Mateo]", "[Lucía, Lucía]")).errors[0]!, /appears twice/);
  assert.match(parseTeam(CHAINED.replace("[Lucía, Mateo]", "[Lucía]")).errors[0]!, /two bots or more/);
});

test("the chain is edited by name, whatever the case, and cleared with an empty list", () => {
  const { team } = parseTeam(TEAM).parsed!;
  const set = applyLimitEdit(team, { chain: ["lucía", "ANA"] });
  assert.deepEqual(set.def?.chain, ["Lucía", "Ana"]);
  assert.equal(applyLimitEdit(set.def!, { chain: [] }).def?.chain, undefined);
  assert.match(applyLimitEdit(team, { chain: ["Lucía", "Nadie"] }).errors[0]!, /no bot "Nadie"/);
});

test("renaming a bot keeps it in the chain and as the reviewer", () => {
  const def = renameInTeam(parseTeam(CHAINED.replace("[Lucía, Mateo]", "[Mateo, Ana]")).parsed!.team, "Ana", "Eva");
  assert.deepEqual(def.chain, ["Mateo", "Eva"]);
  assert.equal(def.bots[1]!.reviewer, "Eva");
  assert.deepEqual(checkRefs(def), []);
});

test("an assistant has no channel of its own", () => {
  const team = {
    name: "X",
    tagline: "",
    needs: { channels: [], apps: [], optional: [] },
    channels: [{ id: "messaging", approval: "per_message" as const, limits: {} }],
    sources: [],
    first_tasks: [],
    bots: [{ name: "Sara", kind: "assistant" as const, instructions: "", skills: [], sources: [], channel: "messaging", routines: [] }],
  } as unknown as TeamDef;
  assert.deepEqual(checkRefs(team), ["bots.Sara: an assistant has no channel"]);
});

test("a five-field cron is required, and a team needs at least one bot", () => {
  assert.ok(parseTeam(TEAM.replace('cron: "0 9 * * 1-5"', 'cron: "0 9 * *"')).errors[0]?.includes("five fields"));
  const { errors } = parseTeam("---\nname: X\nbots: []\n---\n");
  assert.ok(errors.some((e) => e.startsWith("bots:")));
});

test("broken front matter comes back as an error, never as a throw", () => {
  const { parsed, errors } = parseTeam("---\nname: [unclosed\n---\n");
  assert.equal(parsed, null);
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /front matter/);
});

test("a team round-trips through render", () => {
  const { parsed } = parseTeam(TEAM);
  const again = parseTeam(renderTeam(parsed!));
  assert.deepEqual(again.errors, []);
  assert.deepEqual(again.parsed!.team, parsed!.team);
  assert.equal(again.parsed!.readme, parsed!.readme);
});

test("missingNeeds names only what is not connected", () => {
  const { parsed } = parseTeam(TEAM);
  assert.deepEqual(missingNeeds(parsed!.team, { apps: ["google-sheets"], channels: [] }), {
    apps: [],
    channels: ["messaging"],
    optional: ["brave-search"],
  });
});

test("a channel that goes out as the user keeps per-message approval, whatever the team says", () => {
  const { parsed } = parseTeam(TEAM.replace("  - id: messaging", "  - id: messaging\n    approval: none"));
  const team = parsed!.team;
  assert.equal(approvalFor(team, "messaging"), "none");
  assert.equal(approvalFor(team, "messaging", { identityIsUsers: true }), "per_message");
  assert.equal(approvalFor(team, "no-existe"), "per_message", "an unknown channel is never free to send");
});

test("teamSlug makes one safe path segment", () => {
  assert.equal(teamSlug("Ventas — colegios"), "ventas-colegios");
  assert.equal(teamSlug("Atención al Cliente"), "atencion-al-cliente");
  assert.equal(teamSlug("../../etc"), "etc");
  assert.equal(teamSlug("///"), "team");
});

test("sheetTitle puts the workspace in", () => {
  assert.equal(sheetTitle("Ventas — {workspace}", "IdeasCol"), "Ventas — IdeasCol");
  assert.equal(sheetTitle("Ventas", "IdeasCol"), "Ventas");
});

test("the plan says exactly what gets created, with stable colours and shapes", () => {
  const { parsed } = parseTeam(TEAM);
  const plan = teamPlan(parsed!.team, { workspaceName: "IdeasCol" });
  assert.equal(plan.slug, "ventas");
  assert.equal(plan.sheetTitle, "Ventas — IdeasCol");
  assert.deepEqual(plan.skills, ["venta-en-frio", "editor-anti-ia"]);
  assert.deepEqual(plan.bots.map((b) => b.botKind), ["bot", "bot", "assistant"]);
  assert.equal(plan.bots[0]!.routines[0]!.name, "Lucía 1", "an unnamed routine is named after its bot");
  assert.equal(plan.bots[1]!.routines.length, 0);
  // Same team, same look, on any machine.
  const again = teamPlan(parsed!.team, { workspaceName: "IdeasCol" });
  assert.deepEqual(plan.bots.map((b) => [b.color, b.shape]), again.bots.map((b) => [b.color, b.shape]));
  for (const b of plan.bots) assert.match(b.color, /^#[0-9a-f]{6}$/i);
});

test("a team with no store plans no spreadsheet", () => {
  const { parsed } = parseTeam(TEAM.replace(/store:[\s\S]*?channels:/, "channels:"));
  assert.equal(parsed!.team.store, undefined);
  assert.equal(teamPlan(parsed!.team).sheetTitle, null);
});

test("capturing takes the bots as the truth and keeps what only the team knows", () => {
  const { parsed } = parseTeam(TEAM);
  const captured = capturedTeam(
    {
      name: "Ventas",
      tagline: "Encuentra clientes y les escribe",
      measuredOn: "WhatsApp Web, número propio",
      bots: [
        { name: "Lucía", kind: "bot", role: "Busca y califica", instructions: "Nuevas instrucciones.", color: "#14b8a6", shape: "blob", skills: ["lead-research"], routines: [{ name: "Lucía 1", cron: "0 9 * * 1-5", prompt: "Busca leads nuevos" }] },
        { name: "Mateo", kind: "bot", role: null, instructions: "", color: "#3b82f6", shape: "squircle", skills: ["venta-en-frio"], routines: [] },
        { name: "Ana", kind: "assistant", role: "Revisa el tono", instructions: "", color: "#8b5cf6", shape: "circle", skills: [], routines: [] },
      ],
    },
    parsed!.team,
  );
  // The person's edits win.
  assert.equal(captured.team.bots[0]!.role, "Busca y califica");
  assert.equal(captured.team.bots[0]!.instructions, "Nuevas instrucciones.");
  // What a bot does not carry comes from the stored definition.
  assert.deepEqual(captured.team.bots[0]!.sources, ["maps"]);
  assert.equal(captured.team.bots[1]!.channel, "messaging");
  assert.equal(captured.team.bots[1]!.reviewer, "Ana");
  assert.deepEqual(captured.team.channels, parsed!.team.channels);
  assert.equal(captured.team.store?.name, "Ventas — {workspace}");
  assert.match(captured.readme, /Medido en: WhatsApp Web/);
  // And it parses again.
  assert.deepEqual(parseTeam(renderTeam(captured)).errors, []);
});

test("a bot turned into an assistant drops the channel instead of exporting a team that will not parse", () => {
  const { parsed } = parseTeam(TEAM);
  const captured = capturedTeam(
    {
      name: "Ventas",
      tagline: "",
      bots: [{ name: "Mateo", kind: "assistant", role: null, instructions: "", color: "#3b82f6", shape: "squircle", skills: [], routines: [] }],
    },
    parsed!.team,
  );
  assert.equal(captured.team.bots[0]!.channel, undefined);
  assert.deepEqual(parseTeam(renderTeam(captured)).errors, []);
});

test("a reviewer who is no longer on the team is dropped", () => {
  const { parsed } = parseTeam(TEAM);
  const captured = capturedTeam(
    { name: "Ventas", tagline: "", bots: [{ name: "Mateo", kind: "bot", role: null, instructions: "", color: "#3b82f6", shape: "squircle", skills: [], routines: [] }] },
    parsed!.team,
  );
  assert.equal(captured.team.bots[0]!.reviewer, undefined, "Ana was deleted, so nothing points at her");
  assert.deepEqual(parseTeam(renderTeam(captured)).errors, []);
});

test("the shared numbers can be changed, within the format's own ranges", () => {
  const { parsed } = parseTeam(TEAM);
  const def = parsed!.team;

  const quota = applyLimitEdit(def, { newRowsPerDay: 120 });
  assert.deepEqual(quota.errors, []);
  assert.equal(quota.def!.sources[0]!.limits.new_rows_per_day, 120);
  assert.equal(def.sources[0]!.limits.new_rows_per_day, 60, "the original is left alone");

  const cadence = applyLimitEdit(def, { maxTouches: 6, perProspectPerDay: 2, hours: "09:00-18:00" });
  assert.deepEqual(cadence.errors, []);
  assert.deepEqual(cadence.def!.channels[0]!.limits, {
    ...def.channels[0]!.limits,
    max_touches: 6,
    per_prospect_per_day: 2,
    hours: "09:00-18:00",
  });

  assert.equal(applyLimitEdit(def, { hours: null }).def!.channels[0]!.limits.hours, undefined);
  assert.match(applyLimitEdit(def, { hours: "22:00-02:00" }).errors[0]!, /end the same day/i);
  assert.match(applyLimitEdit(def, { hours: "por la mañana" }).errors[0]!, /08:00-12:00/);
  // The numbers the sheet offers answer in the language the sheet is written in.
  assert.match(applyLimitEdit(def, { maxTouches: 0 }).errors[0]!, /1 or more/i);
  assert.match(applyLimitEdit(def, { newRowsPerDay: 2.5 }).errors[0]!, /whole number/i);
  assert.match(applyLimitEdit(def, { maxTouches: 999 }).errors[0]!, /50 is the most/i);
});

test("the breaker can be moved but not switched off", () => {
  const def = parseTeam(TEAM).parsed!.team;

  assert.equal(applyLimitEdit(def, { stopAfter: 30 }).def!.channels[0]!.stop_if!.replies_in_last, 30);
  assert.equal(applyLimitEdit(def, { stopAfter: 5 }).def!.channels[0]!.stop_if!.equals, 0, "what counts as no reply is kept");
  for (const off of [0, 1, 2]) {
    assert.match(applyLimitEdit(def, { stopAfter: off }).errors[0]!, /cannot be switched off/i, String(off));
  }
});

test("an edit names the channel or source it means, so a second one is not touched", () => {
  const def = parseTeam(TEAM).parsed!.team;
  const two: TeamDef = {
    ...def,
    // A deep copy: two channels parsed from YAML never share their limits.
    channels: [def.channels[0]!, { ...structuredClone(def.channels[0]!), id: "otro" }],
  };
  const r = applyLimitEdit(two, { channelId: "otro", maxTouches: 9 });
  assert.equal(r.def!.channels[1]!.limits.max_touches, 9);
  assert.equal(r.def!.channels[0]!.limits.max_touches, def.channels[0]!.limits.max_touches);
  assert.match(applyLimitEdit(two, { channelId: "ninguno", maxTouches: 9 }).errors[0]!, /no channel to pace/i);
});

test("the pause between messages is changed, checked and cleared", () => {
  const { team } = parseTeam(TEAM).parsed!;
  const set = applyLimitEdit(team, { pause: "5 m" });
  assert.deepEqual(set.errors, []);
  assert.equal(set.def!.channels[0]!.limits.pause_between_actions, "5m");
  assert.equal(applyLimitEdit(set.def!, { pause: null }).def!.channels[0]!.limits.pause_between_actions, undefined);
  assert.match(applyLimitEdit(team, { pause: "cinco minutos" }).errors[0]!, /reads like 5m/);
  assert.match(applyLimitEdit(team, { pause: "3h" }).errors[0]!, /reads like/);
  assert.match(applyLimitEdit(team, { pause: "180m" }).errors[0]!, /2 hours is the most/);
});

// ---- Moving a bot in or out of a team (D-136) ---------------------------------

const bot = (o: Partial<{ id: string; name: string; kind: string; teamId: string | null; projectId: string | null; workspaceId: string }> = {}) => ({
  id: "b1",
  name: "Lucia",
  kind: "bot",
  teamId: null,
  projectId: null,
  workspaceId: "ws",
  ...o,
});
const ventas = { id: "t1", name: "Ventas", workspaceId: "ws", memberNames: ["Mateo"] };

test("any bot may join a team of its workspace", () => {
  assert.equal(membershipProblem({ bot: bot(), from: null, to: ventas }), null);
  assert.equal(membershipProblem({ bot: bot({ kind: "nexus", projectId: "p1" }), from: null, to: ventas }), null);
  assert.deepEqual(membershipProblem({ bot: bot(), from: null, to: { ...ventas, workspaceId: "other" } }), { code: "otherWorkspace" });
});

test("the team's chat is the team, and a chat with nothing built would become one", () => {
  assert.deepEqual(membershipProblem({ bot: bot({ kind: "nexus", teamId: "t0" }), from: { name: "X", holder: null }, to: null }), { code: "teamChat" });
  assert.deepEqual(membershipProblem({ bot: bot({ kind: "nexus" }), from: null, to: ventas }), { code: "setupChat" });
});

test("two bots of a team never share a name, whatever the case", () => {
  assert.deepEqual(membershipProblem({ bot: bot({ name: "mateo" }), from: null, to: ventas }), { code: "nameTaken", team: "Ventas", name: "mateo" });
});

test("the bot holding the channel: refused when alone, asked when another can carry it", () => {
  const leaving = bot({ teamId: "t1" });
  const from = (alone: boolean) => ({ name: "Ventas", holder: { id: "b1", alone } });
  assert.deepEqual(membershipProblem({ bot: leaving, from: from(true), to: null }), { code: "channelOnly", team: "Ventas", name: "Lucia" });
  assert.deepEqual(membershipProblem({ bot: leaving, from: from(false), to: null }), { code: "channelShared", team: "Ventas", name: "Lucia" });
  assert.equal(membershipProblem({ bot: leaving, from: from(false), to: null, confirmed: true }), null);
});

test("leaving takes a bot out of the order, and an order of one is dropped", () => {
  const def = { chain: ["A", "B", "C"] } as unknown as TeamDef;
  assert.deepEqual(withoutMember(def, "B").chain, ["A", "C"]);
  assert.equal(withoutMember({ chain: ["A", "B"] } as unknown as TeamDef, "B").chain, undefined);
  assert.equal(withoutMember(def, "Z"), def);
});
