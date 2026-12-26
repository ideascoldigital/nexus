import assert from "node:assert/strict";
import { test } from "node:test";

// Env setup must stay above the @nexux/db import.
import { setActiveWorkspace } from "../app/api/workspace-routes.test-setup";
import { prisma } from "@nexux/db";

import { POST as createBotRoute } from "../app/api/bots/route";
import {
  nexusClaudeArgs,
  parseClaudeOutput,
  timeoutMessage,
  renderNexusIntro,
  renderTeamIntro,
  renderNexusSystemPrompt,
  renderNexusTeam,
  mentionedTeammates,
  withMentionNote,
  withTeamNote,
} from "./nexus-assistant";

const flag = (args: string[], name: string) => args[args.indexOf(name) + 1];

test("the Nexus chat runs like a claude session: its tools, the user's config, plus Nexus's", () => {
  const args = nexusClaudeArgs({
    prompt: "hola",
    systemPrompt: "SYS",
    mcpConfig: '{"mcpServers":{}}',
    allowedTools: ["mcp__nexus__nexux_create_project", "mcp__nexus__nexux_scan_directory"],
  });
  assert.equal(flag(args, "-p"), "hola");
  assert.equal(flag(args, "--tools"), "default"); // Claude Code's own tools: shell, files, web, subagents (D-107)
  assert.equal(flag(args, "--permission-mode"), "bypassPermissions"); // no one at a terminal to answer prompts
  assert.ok(!args.includes("--strict-mcp-config")); // the user's MCP servers too, like a claude session
  assert.equal(flag(args, "--allowedTools"), "mcp__nexus__nexux_create_project,mcp__nexus__nexux_scan_directory");
  assert.equal(flag(args, "--setting-sources"), "user,project,local"); // the chosen config, then the project's (D-108)
  assert.ok(!args.includes("--disable-slash-commands")); // skills and commands work
  assert.ok(!args.includes("--resume"));
  const resumed = nexusClaudeArgs({ prompt: "x", systemPrompt: "", mcpConfig: "{}", allowedTools: [], resume: "s1", model: "opus" });
  assert.equal(flag(resumed, "--resume"), "s1");
  assert.equal(flag(resumed, "--model"), "opus");
  assert.ok(!resumed.includes("--effort"));
  const effort = nexusClaudeArgs({ prompt: "x", systemPrompt: "", mcpConfig: "{}", allowedTools: [], effort: "xhigh" });
  assert.equal(flag(effort, "--effort"), "xhigh");
  const bogus = nexusClaudeArgs({ prompt: "x", systemPrompt: "", mcpConfig: "{}", allowedTools: [], effort: "--yolo" });
  assert.ok(!bogus.includes("--effort"));
});

test("a reply, its session and cost are read from the CLI's JSON", () => {
  const out = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "¡Hola!", session_id: "abc", total_cost_usd: 0.02 });
  assert.deepEqual(parseClaudeOutput(out, "", 0), { ok: true, result: "¡Hola!", error: undefined, sessionId: "abc", costUsd: 0.02, tokens: null });
  const withUsage = JSON.stringify({ type: "result", subtype: "success", result: "ok", usage: { input_tokens: 7, output_tokens: 9, cache_read_input_tokens: 100 }, modelUsage: { "claude-opus-5-5": { outputTokens: 9 } } });
  assert.deepEqual(parseClaudeOutput(withUsage, "", 0).tokens, { input: 7, output: 9, cacheRead: 100, cacheWrite: 0, model: "claude-opus-5-5" });
  const failed = JSON.stringify({ is_error: true, result: "Credit balance is too low", session_id: "abc" });
  assert.equal(parseClaudeOutput(failed, "", 1).error, "Credit balance is too low");
  const noSession = JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["No conversation found with session ID: abc"] });
  assert.equal(parseClaudeOutput(noSession, "", 1).error, "No conversation found with session ID: abc");
  assert.deepEqual(parseClaudeOutput("", "Error: not logged in\n", 1), { ok: false, error: "Error: not logged in" });
  assert.deepEqual(parseClaudeOutput("", "", null, true), { ok: false, canceled: true });
});

test("stream-json: the result event is read, not whatever line came last", () => {
  const stream = [
    JSON.stringify({ type: "system", subtype: "init", session_id: "s1" }),
    JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Listo.", session_id: "s1" }),
    JSON.stringify({ type: "system", subtype: "status" }),
  ].join("\n");
  assert.equal(parseClaudeOutput(stream, "", 0).result, "Listo.");
  // Stopped before any result: never "status" as the error.
  const stopped = JSON.stringify({ type: "system", subtype: "status" });
  assert.notEqual(parseClaudeOutput(stopped, "", 143).error, "status");
  // Ended without a result: the raw stream is never shown as the error.
  const cut = JSON.stringify({ type: "tool_progress", tool_name: "Bash", heartbeat: true });
  assert.equal(parseClaudeOutput(cut, "", 143).error, "Claude Code stopped before finishing (exit code 143).");
  assert.equal(parseClaudeOutput(cut, "", null).error, "Claude Code stopped before finishing.");
  assert.equal(parseClaudeOutput(cut, "fatal: out of memory\n", 137).error, "fatal: out of memory");
});

test("time limits read as such, never as the user's stop", () => {
  assert.match(timeoutMessage("idle"), /15 minutes went by with no progress/);
  assert.match(timeoutMessage("max"), /1-hour limit/);
});

test("the new-project chat asks where the code comes from; a project chat knows its project", () => {
  assert.match(renderNexusSystemPrompt(null), /no project yet/);
  assert.match(renderNexusSystemPrompt(null), /never ask the user to paste a token/);
  assert.match(renderNexusSystemPrompt({ id: "p1", name: "Acme" }), /project "Acme" \(projectId p1\)/);
  // fnpm is the default when installed; otherwise only mentioned.
  assert.match(renderNexusSystemPrompt(null, { fnpm: true }), /fnpm setup <pm>; fnpm install && fnpm run <script>/);
  assert.doesNotMatch(renderNexusSystemPrompt(null), /fnpm setup/);
  assert.match(renderNexusIntro("revisa las campañas"), /^\[nexux:intro\]/);
  assert.match(renderNexusIntro(null), /Spanish/);
});

test("a project chat is created from the New Bot dialog, with no computer and its greeting queued", async () => {
  await prisma.workspace.upsert({ where: { id: "ws-default" }, update: {}, create: { id: "ws-default", name: "Mine" } });
  setActiveWorkspace("ws-default");
  const res = await createBotRoute(
    new Request("http://x/api/bots", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "nexus", name: "Tienda" }),
    }) as never,
  );
  assert.equal(res.status, 201);
  const chat = await res.json();
  assert.equal(chat.kind, "nexus");
  assert.equal(chat.name, "Tienda");
  assert.equal(chat.projectId, null);
  // The greeting is queued on its host session (tests never start Claude).
  for (let i = 0; i < 20; i++) {
    if (await prisma.botRun.count({ where: { botId: chat.id } })) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const run = await prisma.botRun.findFirst({ where: { botId: chat.id }, include: { session: true } });
  assert.match(run?.prompt ?? "", /^\[nexux:intro\]/);
  assert.equal(run?.session.containerName, "nexus-host");
  assert.equal(run?.session.status, "host");
});

test("the chat's instructions name its connected apps and offer the rest with a connect card", () => {
  const prompt = renderNexusSystemPrompt(null, {
    apps: {
      servers: { mongodb: { type: "stdio", command: "node" } },
      connected: [{ id: "mongodb", name: "MongoDB" }],
      connectable: [{ id: "slack", name: "Slack", tagline: "Read and post messages" }],
    },
  });
  assert.match(prompt, /MongoDB \(mcp__mongodb__\*\)/);
  assert.match(prompt, /- `slack` — Slack/);
  assert.match(prompt, /```connect-app/);
  assert.match(prompt, /nexux_gmail_send sends at once/);
  // Nothing left to connect: no card offered.
  assert.doesNotMatch(renderNexusSystemPrompt(null, { apps: { servers: {}, connected: [], connectable: [] } }), /```connect-app/);
});

test("the chat's commands inherit a shell's environment and the Claude token, none of Nexus's secrets", async () => {
  const { nexusChatEnv } = await import("./nexus-assistant");
  const env = nexusChatEnv(
    {
      PATH: "/opt/homebrew/bin:/usr/bin",
      HOME: "/Users/me",
      LANG: "es_CO.UTF-8",
      NVM_DIR: "/Users/me/.nvm",
      NEXUX_VAULT_KEY: "vault",
      DATABASE_URL: "file:./nexux.db",
      ANTHROPIC_API_KEY: "sk-ant",
      CLAUDE_CONFIG_DIR: "/x",
      OPENAI_API_KEY: "sk-openai",
    },
    "oauth-token",
  );
  assert.deepEqual(env, {
    PATH: "/opt/homebrew/bin:/usr/bin",
    HOME: "/Users/me",
    LANG: "es_CO.UTF-8",
    NVM_DIR: "/Users/me/.nvm",
    CLAUDE_CODE_OAUTH_TOKEN: "oauth-token",
    // No background Bash: it kept `claude -p` (and the message) alive forever.
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    // The Artifact tool, which `claude -p` leaves out otherwise.
    CLAUDE_CODE_ARTIFACT: "1",
  });
});

test("the message ends at Claude's result line, not at a line that only mentions one", async () => {
  const { isResultLine } = await import("./nexus-assistant");
  assert.equal(isResultLine('{"type":"result","subtype":"success","result":"Listo"}'), true);
  assert.equal(isResultLine('{"type":"assistant","message":{"content":[{"type":"text","text":"\\"result\\""}]}}'), false);
  assert.equal(isResultLine('{"type":"result"'), false);
  assert.equal(isResultLine(""), false);
});

test("renderNexusTeam lists teammates and how to message them", () => {
  assert.equal(renderNexusTeam([]), "");
  const t = renderNexusTeam([
    { name: "GitOps", role: "Project", kind: "nexus", project: { name: "gitops" } },
    { name: "Ads", role: "Runs the ad campaigns", kind: "bot", project: null },
  ]);
  assert.match(t, /```handoff/);
  assert.match(t, /- GitOps — chat for the project "gitops"/);
  assert.match(t, /- Ads — Runs the ad campaigns/);
  assert.match(t, /@Name/);
  assert.match(t, /Never say you cannot reach another bot/);
  assert.match(t, /before you do any task, ask what kind of work it is/);
});

test("withTeamNote reminds the chat of its team on every message", () => {
  const team = [
    { name: "GitOps", role: "Project", kind: "nexus", project: { name: "gitops" } },
    { name: "Ads", role: "Runs the ad campaigns", kind: "bot", project: null },
  ];
  assert.equal(withTeamNote("hola", []), "hola");
  const plain = withTeamNote("despliega esto", team);
  assert.ok(plain.startsWith("despliega esto\n\n(Nexus: your teammates are GitOps (chat for the project \"gitops\""));
  assert.match(plain, /Ads \(Runs the ad campaigns\)/);
  assert.match(plain, /check whose job it is/);
  // An @mention gets the full handoff hint instead.
  assert.match(withTeamNote("pásale a @GitOps", team), /```handoff\n\{"to":"GitOps"/);
});

test("mentionedTeammates finds @Name, longest name first, not inside a longer word", () => {
  const team = [{ name: "GitOps" }, { name: "Trading" }, { name: "Trading Journal" }];
  assert.deepEqual(mentionedTeammates("no, pásale a @GitOps que lo haga", team).map((t) => t.name), ["GitOps"]);
  assert.deepEqual(mentionedTeammates("@trading journal y @gitops", team).map((t) => t.name), ["Trading Journal", "GitOps"]);
  assert.deepEqual(mentionedTeammates("@GitOpsX", team), []);
  assert.deepEqual(mentionedTeammates("sin menciones", team), []);
});

test("withMentionNote adds a self-contained handoff hint only when someone is mentioned", () => {
  assert.equal(withMentionNote("hola", []), "hola");
  const out = withMentionNote("pásale a @GitOps", [{ name: "GitOps" }]);
  assert.ok(out.startsWith("pásale a @GitOps\n"));
  assert.match(out, /```handoff\n\{"to":"GitOps"/);
  assert.match(out, /don't write it to a file/);
});

test("the chat never gets Claude Code's agent-session tools", () => {
  const args = nexusClaudeArgs({ prompt: "x", systemPrompt: "s", mcpConfig: "{}", allowedTools: ["Bash"] });
  const i = args.indexOf("--disallowedTools");
  assert.ok(i > 0);
  assert.match(args[i + 1]!, /ListAgents/);
  assert.match(args[i + 1]!, /SendMessage/);
});

test("a chat that outgrew Claude's context is told apart, and starts over from its latest messages", async () => {
  const { isPromptTooLong, withRecap } = await import("./nexus-assistant");
  const failed = JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Prompt is too long", session_id: "abc" });
  assert.equal(isPromptTooLong(parseClaudeOutput(failed, "", 1).error), true);
  assert.equal(isPromptTooLong("Credit balance is too low"), false);
  assert.equal(isPromptTooLong(undefined), false);

  assert.equal(withRecap("hola", []), "hola");
  const text = withRecap("¿y ahora?", [
    { prompt: "muéstrame los pips", result: "x".repeat(5_000) },
    { prompt: "gracias", result: null },
  ]);
  assert.match(text, /new conversation/);
  assert.match(text, /User: muéstrame los pips\nYou: x+…/);
  assert.ok(text.length < 4_000);
  assert.ok(text.endsWith("¿y ahora?"));
});

test("/compact alone is the command; how full the chat is comes from its own last message", async () => {
  const { isCompactCommand, contextUse, shouldCompact } = await import("./nexus-assistant");
  assert.equal(isCompactCommand(" /compact "), true);
  assert.equal(isCompactCommand("/COMPACT"), true);
  assert.equal(isCompactCommand("/compact the logs"), false);
  assert.equal(isCompactCommand("compact"), false);

  const usage = (input: number, parent: string | null = null) =>
    JSON.stringify({
      type: "assistant",
      parent_tool_use_id: parent,
      message: { usage: { input_tokens: input, cache_read_input_tokens: 100_000, cache_creation_input_tokens: 5_000, output_tokens: 1_000 } },
    });
  const result = (window?: number) =>
    JSON.stringify({ type: "result", result: "ok", modelUsage: window ? { "claude-x": { contextWindow: window } } : {} });
  // The chat's last message counts; a subagent's does not.
  const out = [usage(10), usage(60_000), usage(900_000, "toolu_1"), result(200_000)].join("\n");
  assert.deepEqual(contextUse(out), { used: 166_000, window: 200_000 });
  assert.equal(shouldCompact(contextUse(out)), true);
  assert.deepEqual(contextUse([usage(10), result()].join("\n")), { used: 106_010, window: 200_000 });
  assert.equal(shouldCompact({ used: 166_000, window: 1_000_000 }), false);
  assert.equal(contextUse("not json\n" + result(200_000)), null);
  assert.equal(shouldCompact(null), false);
});

test("the same chat opens a team: the questions that change between companies, no folder", () => {
  const intro = renderTeamIntro(null);
  assert.match(intro, /^\[nexux:intro\]/);
  assert.match(intro, /choices/, "each question is a tap, not an essay");
  // The channel is first because it is what does not transfer: what a personal
  // number measures says nothing about a business template (spec 43).
  assert.ok(
    intro.indexOf("Where do they write") < intro.indexOf("already have a skill"),
    "the channel is asked before the skill",
  );
  assert.match(intro, /nexux_install_team \(dryRun first, always\)/);
  assert.match(intro, /Never install without showing it first/);
  assert.match(intro, /Do not ask them for a folder or a path/, "that was the thing to get rid of");
});

test("a team chat is created by the same route, and greets as a team", async () => {
  const res = await createBotRoute(
    new Request("http://x/api/bots", {
      method: "POST",
      headers: { "content-type": "application/json" },
      // Empty, as the dialog sends it: the schema's min(1) refused this and the
      // quiet line answered with "Could not create the bot (400)".
      body: JSON.stringify({ kind: "nexus", intent: "team", name: "" }),
    }) as never,
  );
  assert.equal(res.status, 201);
  const chat = await res.json();
  assert.equal(chat.kind, "nexus");
  assert.equal(chat.role, "New team");
  for (let i = 0; i < 20; i++) {
    if (await prisma.botRun.count({ where: { botId: chat.id } })) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const run = await prisma.botRun.findFirst({ where: { botId: chat.id } });
  assert.match(run?.prompt ?? "", /work team/, "the team opening, not the project one");
  assert.doesNotMatch(run?.prompt ?? "", /where the code comes from/);
});
