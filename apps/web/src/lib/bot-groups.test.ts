import assert from "node:assert/strict";
import test from "node:test";

import { groupBots, groupCount, leadFirst, moveTeam, orderTeams, splitDisabled } from "./bot-groups";

const bot = (name: string, teamId: string | null = null) => ({ name, teamId });
const names = new Map([
  ["set_v", "Ventas"],
  ["set_s", "Soporte"],
]);

test("no team at all: one flat list, nothing new on screen", () => {
  const bots = [bot("Nexus"), bot("Dani"), bot("Lucía")];
  assert.equal(groupCount(bots), 1);
  assert.deepEqual(groupBots(bots, names), { grouped: false, bots });
});

test("one team with every bot in it stays flat: a heading over the whole list says nothing", () => {
  const bots = [bot("Lucía", "set_v"), bot("Mateo", "set_v"), bot("Ana", "set_v")];
  assert.equal(groupCount(bots), 1);
  assert.equal(groupBots(bots, names).grouped, false);
});

test("one team plus a loose bot groups, and the loose ones come first without a heading", () => {
  const bots = [bot("Nexus"), bot("Lucía", "set_v"), bot("Mateo", "set_v")];
  const g = groupBots(bots, names);
  assert.equal(g.grouped, true);
  if (!g.grouped) return;
  assert.equal(g.sections.length, 2);
  assert.deepEqual(g.sections[0], { teamId: null, label: null, bots: [bot("Nexus")] });
  assert.deepEqual(g.sections[1]!.label, "Ventas");
  assert.deepEqual(g.sections[1]!.bots.map((b) => b.name), ["Lucía", "Mateo"]);
});

test("two teams group even with nothing loose, in the order their first bot appears", () => {
  const bots = [bot("Dani", "set_s"), bot("Lucía", "set_v"), bot("Mateo", "set_v")];
  const g = groupBots(bots, names);
  assert.equal(g.grouped, true);
  if (!g.grouped) return;
  assert.deepEqual(g.sections.map((s) => s.label), ["Soporte", "Ventas"]);
  assert.equal(g.sections[0]!.teamId, "set_s");
});

test("a team with no name groups under its id instead of merging", () => {
  const bots = [bot("Nexus"), bot("X", "set_x")];
  const g = groupBots(bots, names);
  assert.equal(g.grouped, true);
  if (!g.grouped) return;
  assert.equal(g.sections[1]!.label, "set_x");
});

test("an empty list is flat, not grouped", () => {
  assert.deepEqual(groupBots([], names), { grouped: false, bots: [] });
  assert.equal(groupCount([]), 0);
});

test("a team the viewer placed by hand stays put; a new one lands after it", () => {
  const sections = [
    { teamId: null, label: null, bots: [] },
    { teamId: "fresh", label: "Installed today", bots: [] },
    { teamId: "a", label: "A", bots: [] },
    { teamId: "b", label: "B", bots: [] },
  ];
  const out = orderTeams(sections, ["b", "a"]);
  assert.deepEqual(
    out.map((s) => s.teamId),
    [null, "b", "a", "fresh"],
  );
});

test("the loose bots are not something a team can be dragged above", () => {
  const sections = [
    { teamId: null, label: null, bots: [] },
    { teamId: "a", label: "A", bots: [] },
  ];
  assert.equal(orderTeams(sections, ["a"])[0]!.teamId, null);
});

test("an order nobody has touched changes nothing", () => {
  const sections = [
    { teamId: "a", label: "A", bots: [] },
    { teamId: "b", label: "B", bots: [] },
  ];
  assert.deepEqual(
    orderTeams(sections, []).map((s) => s.teamId),
    ["a", "b"],
  );
});

test("a drag answers with the whole order, so the next one starts from what was seen", () => {
  assert.deepEqual(moveTeam(["a", "b", "c"], "c", "a"), ["c", "a", "b"]);
  assert.deepEqual(moveTeam(["a", "b", "c"], "a", "c"), ["b", "c", "a"]);
  assert.deepEqual(moveTeam(["a", "b", "c"], "b", "b"), ["a", "b", "c"]);
  // Dropped on a team that is no longer there: it goes last rather than vanishing.
  assert.deepEqual(moveTeam(["a", "b"], "a", "gone"), ["b", "a"]);
});

test("a team's own chat heads its section, whatever moved last", () => {
  const bots = [
    { name: "Vigía", kind: "bot", teamId: "set_v" },
    { name: "Proyecto", kind: "nexus", teamId: "set_v", projectId: "p1" },
    { name: "Ventas", kind: "nexus", teamId: "set_v", projectId: null },
    { name: "Suelto", kind: "bot", teamId: null },
  ];
  const g = groupBots(bots, names);
  assert.equal(g.grouped, true);
  if (!g.grouped) return;
  assert.deepEqual(g.sections[1]!.bots.map((b) => b.name), ["Ventas", "Vigía", "Proyecto"]);
  // A flat list (one team holding every bot) keeps the same rule.
  assert.deepEqual(leadFirst(bots.slice(0, 3)).map((b) => b.name), ["Ventas", "Vigía", "Proyecto"]);
});

test("deactivated bots are set apart and keep their order", () => {
  const bots = [
    { name: "A", disabledAt: null },
    { name: "B", disabledAt: "2026-12-20T00:00:00.000Z" },
    { name: "C" },
    { name: "D", disabledAt: "2026-12-19T00:00:00.000Z" },
  ];
  const { active, disabled } = splitDisabled(bots);
  assert.deepEqual(active.map((b) => b.name), ["A", "C"]);
  assert.deepEqual(disabled.map((b) => b.name), ["B", "D"]);
});
