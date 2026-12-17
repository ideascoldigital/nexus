import assert from "node:assert/strict";
import { test } from "node:test";

import { callTool, toolByName, toolsFor } from "../registry";
import type { InstallTeamInput, InstallTeamResult, NexuxContext, UpdateTeamInput } from "../types";

const answer: InstallTeamResult = {
  team: "Ventas",
  bots: [{ name: "Mateo", kind: "computer" }],
  skills: ["venta-en-frio"],
  routines: 1,
  notes: [],
  warnings: [],
};

function ctx(): { ctx: NexuxContext; seen: InstallTeamInput[] } {
  const seen: InstallTeamInput[] = [];
  const stub = {
    async installTeam(input: InstallTeamInput) {
      seen.push(input);
      return answer;
    },
  } as unknown as NexuxContext;
  return { ctx: stub, seen };
}

const MD = "---\nname: Ventas\nbots:\n  - name: Mateo\n---\nLo que mide.\n";

test("the team tool is behind its own scope, and nothing else reaches it", () => {
  const tool = toolByName("nexux_install_team");
  assert.equal(tool?.scope, "teams:write");
  const withoutIt = toolsFor(["projects:read", "projects:write", "files:write"]);
  assert.equal(
    withoutIt.some((t) => t.name === "nexux_install_team"),
    false,
    "installing a team is not something a project token can do",
  );
});

test("the file arrives as text: a team built by talking has no folder", async () => {
  const { ctx: c, seen } = ctx();
  const out = await callTool(c, ["teams:write"], "nexux_install_team", {
    md: MD,
    skills: [{ name: "venta-en-frio", body: "---\nname: venta-en-frio\n---\nCómo vender.\n" }],
    channelId: "whatsapp-web",
    dryRun: true,
  });
  assert.equal(out.ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.md, MD.trim(), "trimmed, but otherwise exactly the file the model wrote");
  assert.equal(seen[0]!.channelId, "whatsapp-web");
  assert.equal(seen[0]!.dryRun, true);
  assert.deepEqual(
    Object.keys(seen[0]!).sort(),
    ["channelId", "dryRun", "md", "skills"].sort(),
    "no path, no folder, nothing for the user to have ready",
  );
});

test("dryRun is off unless it is asked for: writing is never the accident", async () => {
  const { ctx: c, seen } = ctx();
  await callTool(c, ["teams:write"], "nexux_install_team", { md: MD });
  assert.equal(seen[0]!.dryRun, undefined);
  await callTool(c, ["teams:write"], "nexux_install_team", { md: MD, dryRun: "yes" });
  assert.equal(seen[1]!.dryRun, undefined, "a string is not a yes");
});

test("a skill name that is not a plain folder name is refused", async () => {
  const { ctx: c } = ctx();
  for (const name of ["../escape", "Venta En Frio", "a/b", ""]) {
    const out = await callTool(c, ["teams:write"], "nexux_install_team", {
      md: MD,
      skills: [{ name, body: "x" }],
    });
    assert.equal(out.ok, false, `"${name}" should be refused`);
  }
});

test("a team with no file is refused before it reaches the host", async () => {
  const { ctx: c, seen } = ctx();
  const out = await callTool(c, ["teams:write"], "nexux_install_team", { skills: [] });
  assert.equal(out.ok, false);
  assert.equal(seen.length, 0);
});

function updateCtx(): { ctx: NexuxContext; seen: UpdateTeamInput[] } {
  const seen: UpdateTeamInput[] = [];
  const stub = {
    async updateTeam(input: UpdateTeamInput) {
      seen.push(input);
      return { team: "Ventas", applied: ["new rows a day: 60 → 80"] };
    },
  } as unknown as NexuxContext;
  return { ctx: stub, seen };
}

test("changing a team needs no id in the team's own chat", async () => {
  const { ctx: c, seen } = updateCtx();
  const out = await callTool(c, ["teams:write"], "nexux_update_team", { newRowsPerDay: 80 });
  assert.equal(out.ok, true);
  assert.deepEqual(seen, [{ newRowsPerDay: 80 }]);
});

test("a call that changes nothing is refused rather than reported as done", async () => {
  const { ctx: c, seen } = updateCtx();
  const out = await callTool(c, ["teams:write"], "nexux_update_team", { teamId: "t1" });
  assert.equal(out.ok, false);
  assert.match(out.ok ? "" : out.error, /at least one thing/i);
  assert.equal(seen.length, 0);
});

test("null clears the writing window; a missing hours leaves it alone", async () => {
  const { ctx: c, seen } = updateCtx();
  await callTool(c, ["teams:write"], "nexux_update_team", { hours: null });
  assert.deepEqual(seen[0], { hours: null });
  await callTool(c, ["teams:write"], "nexux_update_team", { maxTouches: 4 });
  assert.ok(!("hours" in seen[1]!), "nothing was said about hours, so nothing is sent");
});

test("the pause goes to the host as written, and null clears it", async () => {
  const { ctx: c, seen } = updateCtx();
  await callTool(c, ["teams:write"], "nexux_update_team", { pause: "3-6m" });
  assert.deepEqual(seen[0], { pause: "3-6m" });
  await callTool(c, ["teams:write"], "nexux_update_team", { pause: null });
  assert.deepEqual(seen[1], { pause: null });
});

test("the numbers are clamped before they reach the host", async () => {
  const { ctx: c, seen } = updateCtx();
  await callTool(c, ["teams:write"], "nexux_update_team", { maxTouches: 9999, newRowsPerDay: 0 });
  assert.equal(seen[0]!.maxTouches, 100);
  assert.equal(seen[0]!.newRowsPerDay, 1);
});

test("changing a team is behind the same scope as installing one", () => {
  assert.equal(toolByName("nexux_update_team")?.scope, "teams:write");
  assert.ok(!toolsFor(["tasks:write"]).some((t) => t.name === "nexux_update_team"));
});

test("it offers nothing a bot owns: no job, no instructions, no routine", () => {
  const schema = toolByName("nexux_update_team")!.inputSchema as { properties: Record<string, unknown> };
  const keys = Object.keys(schema.properties);
  assert.deepEqual(keys.filter((k) => /role|instruction|routine|skill|approval/i.test(k)), []);
  assert.ok(keys.includes("stopAfter"), "the breaker moves, it just has a floor the host keeps");
});

test("the work order goes through as names, and anything else is refused", async () => {
  const { ctx: c, seen } = updateCtx();
  await callTool(c, ["teams:write"], "nexux_update_team", { chain: ["Explorador", "Redactor"] });
  assert.deepEqual(seen, [{ chain: ["Explorador", "Redactor"] }]);
  const out = await callTool(c, ["teams:write"], "nexux_update_team", { chain: "Explorador" });
  assert.equal(out.ok, false);
  assert.equal(seen.length, 1);
});
