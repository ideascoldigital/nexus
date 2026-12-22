import assert from "node:assert/strict";
import { test } from "node:test";

import { renderBotSystemPrompt } from "@nexux/sandbox";

import {
  HANDOFF_FENCE,
  botLink,
  botPath,
  botLinksIn,
  findTeammate,
  handoffForClaude,
  handoffRun,
  parseBotLink,
  parseHandoffBlocks,
  renderHandoffPrompt,
  withLinkNote,
} from "./bot-handoffs";
import { promptLabel, splitReply } from "./bot-routines";
import { botPreview, withEarlierContext } from "./bot-view";

const block = (o: unknown) => "```handoff\n" + JSON.stringify(o) + "\n```";

test("handoff blocks are parsed out; malformed ones dropped", () => {
  const text = [
    "Le pedí el banner a Creative Designer.",
    block({ to: "Creative Designer", message: "Banner 1080x1080 para el lanzamiento" }),
    block({ to: "", message: "x" }),
    block({ to: "Maya" }),
    "```handoff\nnope\n```",
  ].join("\n");
  const { body, handoffs } = parseHandoffBlocks(text);
  assert.equal(body, "Le pedí el banner a Creative Designer.");
  assert.deepEqual(handoffs, [{ to: "Creative Designer", message: "Banner 1080x1080 para el lanzamiento" }]);
  assert.deepEqual(splitReply(text).handoffs, handoffs);
  assert.equal(splitReply(text).body, "Le pedí el banner a Creative Designer.");
});

test("a teammate's message round-trips through the run prompt", () => {
  const p = renderHandoffPrompt({ fromId: "bot_1", fromName: "Marketero", hop: 2, sourceRunId: "run_9", message: "Hola\nsegunda línea" });
  assert.deepEqual(handoffRun(p), {
    fromId: "bot_1",
    fromName: "Marketero",
    hop: 2,
    sourceRunId: "run_9",
    wantsReply: false,
    message: "Hola\nsegunda línea",
  });
  // Older messages carried no thread.
  assert.equal(handoffRun("[nexux:from:bot_1:1] Marketero\nHola")?.sourceRunId, null);
  assert.equal(handoffRun("hola"), null);
  assert.equal(promptLabel(p), "Message from Marketero");
  assert.equal(
    botPreview({ prompt: p, status: "queued", result: null, error: null, needsInput: false }),
    "Marketero: Hola segunda línea",
  );
  assert.match(withEarlierContext("x", [{ prompt: p, result: "listo" }]), /Your teammate Marketero wrote: Hola/);
  const forClaude = handoffForClaude({ fromName: "Marketero", message: "Hola" });
  assert.match(forClaude, /teammate "Marketero" \(another bot .* not the user\)/);
  assert.match(forClaude, /Do NOT message Marketero back just to acknowledge/);
  assert.match(forClaude, /Hand back to "Marketero" only when they must act/);
});

test("teammates are matched by name, ignoring case and spacing", () => {
  const team = [
    { id: "a", name: "Creative Designer" },
    { id: "b", name: "Maya" },
  ];
  assert.equal(findTeammate(team, "creative  designer")?.id, "a");
  assert.equal(findTeammate(team, " MAYA ")?.id, "b");
  assert.equal(findTeammate(team, "Designer"), null);
});

test("previews say who a message went to", () => {
  const reply = "Listo.\n" + block({ to: "Maya", message: "agenda la reunión" });
  assert.equal(botPreview({ prompt: "x", status: "completed", result: reply, error: null, needsInput: false }), "Listo.");
  const only = block({ to: "Maya", message: "agenda la reunión" });
  assert.equal(botPreview({ prompt: "x", status: "completed", result: only, error: null, needsInput: false }), "Sent to Maya");
});

test("the system prompt teaches the handoff block and lists the team", () => {
  const sys = renderBotSystemPrompt({
    name: "Marketero",
    needsInputMarker: "NEEDS_INPUT:",
    teammates: [{ name: "Creative Designer", role: "Diseño de piezas" }, { name: "Maya" }],
  });
  assert.ok(sys.includes("```" + HANDOFF_FENCE + "\n"));
  assert.match(sys, /- Creative Designer — Diseño de piezas\n- Maya/);
  const example = sys.slice(sys.indexOf("```" + HANDOFF_FENCE));
  assert.equal(parseHandoffBlocks(example.slice(0, example.indexOf("```", 3) + 3)).handoffs.length, 1);
  assert.match(renderBotSystemPrompt({ name: "Solo", needsInputMarker: "Q:" }), /no teammates yet/);
});

test("a teammate's run becomes a thread reply under the sender's run", async () => {
  const { shapeThreadReply } = await import("./bot-view");
  const base = { id: "r2", botId: "mkt", error: null, createdAt: new Date(0), finishedAt: new Date(1) };
  const prompt = renderHandoffPrompt({ fromId: "cd", fromName: "Creative Designer", hop: 1, sourceRunId: "r1", message: "copy?" });
  const [done] = shapeThreadReply({ ...base, prompt, status: "completed", result: "Me encargo. Aquí va el copy." });
  assert.equal(done?.sourceRunId, "r1");
  assert.equal(done?.text, "Me encargo. Aquí va el copy.");
  assert.equal(shapeThreadReply({ ...base, prompt, status: "running", result: null })[0]?.text, null);
  // Not a threaded handoff: no reply.
  assert.deepEqual(shapeThreadReply({ ...base, prompt: "hola", status: "completed", result: "x" }), []);
  assert.deepEqual(shapeThreadReply({ ...base, prompt: "[nexux:from:cd:1] CD\nx", status: "completed", result: "x" }), []);
});

test("a handoff can ask for the answer back; the answer returns as its own message", async () => {
  const { renderReplyPrompt, replyRun, replyForClaude } = await import("./bot-handoffs");
  const { handoffs } = parseHandoffBlocks(block({ to: "Content Writer", message: "3 frases", reply: true }));
  assert.deepEqual(handoffs, [{ to: "Content Writer", message: "3 frases", reply: true }]);
  assert.equal(parseHandoffBlocks(block({ to: "X", message: "m", reply: "yes" })).handoffs[0]?.reply, undefined);

  const p = renderHandoffPrompt({ fromId: "cd", fromName: "Creative Designer", hop: 1, sourceRunId: "r1", wantsReply: true, message: "3 frases" });
  assert.equal(handoffRun(p)?.wantsReply, true);
  assert.equal(handoffRun(p)?.sourceRunId, "r1");
  assert.equal(handoffRun(renderHandoffPrompt({ fromId: "cd", fromName: "CD", hop: 1, sourceRunId: "r1", message: "m" }))?.wantsReply, false);
  assert.match(handoffForClaude({ fromName: "Creative Designer", message: "m", wantsReply: true }), /gets your reply automatically/);

  const back = renderReplyPrompt({ teammateId: "cw", teammateName: "Content Writer", hop: 2, answer: "1. Tu equipo de IA" });
  assert.deepEqual(replyRun(back), { teammateId: "cw", teammateName: "Content Writer", hop: 2, answer: "1. Tu equipo de IA" });
  assert.equal(promptLabel(back), "Continuing with Content Writer's answer");
  assert.equal(botPreview({ prompt: back, status: "queued", result: null, error: null, needsInput: false }), "Content Writer replied");
  assert.match(replyForClaude({ teammateName: "Content Writer", answer: "x" }), /Continue the task/);
});

test("the answer goes back to the teammate once it is an answer, not while it waits on the user", async () => {
  const { owedReply, renderHandoffPrompt, OWED_REPLY_MS } = await import("./bot-handoffs");
  const asked = (r: string | null) => (r ?? "").includes("NEEDS_INPUT:");
  const now = new Date("2026-12-11T01:00:00Z");
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  const request = renderHandoffPrompt({ fromId: "caller", fromName: "Prueba", hop: 1, sourceRunId: "src", wantsReply: true, message: "Busca X y dime" });
  const fyi = renderHandoffPrompt({ fromId: "caller", fromName: "Prueba", hop: 1, sourceRunId: "src", message: "Aplica a esta vacante" });
  const waiting = "Aprueba en tu celular.\n\nNEEDS_INPUT: Aprueba el inicio de sesión";

  // Answered straight away: back it goes, as before.
  assert.equal(owedReply({ prompt: request, result: "Encontré X." }, [], asked, now)?.fromId, "caller");
  // It asked the user first: nothing yet…
  assert.equal(owedReply({ prompt: request, result: waiting }, [], asked, now), null);
  // …then the run after the approval (a wake, or the user's word) carries it.
  const asking = [{ prompt: request, result: waiting, createdAt: ago(5) }];
  const wake = "[nexux:page-moved] …";
  assert.deepEqual(owedReply({ prompt: wake, result: "Vi que aprobaste. Encontré X." }, asking, asked, now)?.hop, 1);
  // Asked again on the way: still owed, and found through both questions.
  const twice = [{ prompt: "ok", result: waiting, createdAt: ago(2) }, ...asking];
  assert.equal(owedReply({ prompt: "listo", result: "Encontré X." }, twice, asked, now)?.fromId, "caller");
  // Already answered (a run in between that didn't ask): nothing owed any more.
  const done = [{ prompt: wake, result: "Encontré X.", createdAt: ago(1) }, ...asking];
  assert.equal(owedReply({ prompt: "gracias", result: "De nada." }, done, asked, now), null);
  // A request that didn't ask for an answer, or one too old, owes nothing.
  assert.equal(owedReply({ prompt: wake, result: "Hecho." }, [{ prompt: fyi, result: waiting, createdAt: ago(5) }], asked, now), null);
  const stale = [{ prompt: request, result: waiting, createdAt: new Date(now.getTime() - OWED_REPLY_MS - 1) }];
  assert.equal(owedReply({ prompt: wake, result: "Hecho." }, stale, asked, now), null);
  // The user's own message after an answered request is not the teammate's business.
  assert.equal(owedReply({ prompt: "otra cosa", result: "Claro." }, [{ prompt: request, result: "Encontré X.", createdAt: ago(3) }], asked, now), null);
});

test("a conversation's link names it, with no host or port in it", () => {
  const link = botLink("cmbot1", "cmconv1");
  assert.equal(link, "nexus://chat/cmbot1/cmconv1");
  assert.deepEqual(parseBotLink(link), { botId: "cmbot1", conversationId: "cmconv1" });
  assert.deepEqual(parseBotLink(`${botLink("cmbot1")}.`), { botId: "cmbot1", conversationId: null });
  assert.equal(botPath({ botId: "cmbot1", conversationId: "cmconv1" }), "/bots?bot=cmbot1&conversation=cmconv1");
  assert.equal(parseBotLink("nexus://chat/a%20b"), null);
  assert.equal(parseBotLink("nexus://chat/cmbot1/cmconv1/extra"), null);
  assert.equal(parseBotLink("nexus://settings/cmbot1"), null);
  // An older link names the host it was copied on; the ids are what count.
  assert.deepEqual(parseBotLink("http://host.docker.internal:3100/bots?bot=cmbot1&conversation=cmconv1."), { botId: "cmbot1", conversationId: "cmconv1" });
  assert.deepEqual(parseBotLink("http://localhost:3100/bots?bot=cmbot1"), { botId: "cmbot1", conversationId: null });
  assert.equal(parseBotLink("Creative Designer"), null);
  assert.equal(parseBotLink("http://localhost:3100/settings?bot=cmbot1"), null);
  assert.equal(parseBotLink("http://localhost:3100/bots?bot=a%20b"), null);
  assert.equal(parseBotLink("javascript:alert(1)//bots?bot=x"), null);
});

test("a message with a conversation's link says how to write to it; a long link survives the handoff block", () => {
  const link = botLink("cmbot1aaaaaaaaaaaaaaaaaaaa", "cmconv1aaaaaaaaaaaaaaaaaaa");
  const prompt = `Avisa a (${link}) cuando termines.`;
  assert.deepEqual(botLinksIn(prompt), [link]);
  const old = "http://host.docker.internal:3100/bots?bot=cmbot1&conversation=cmconv1";
  assert.deepEqual(botLinksIn(`${link}, ${old}.`), [link, old]);
  assert.equal(withLinkNote("sin enlaces"), "sin enlaces");
  const noted = withLinkNote(prompt);
  assert.ok(noted.startsWith(prompt));
  assert.ok(noted.includes("```" + HANDOFF_FENCE));
  const { handoffs } = parseHandoffBlocks(block({ to: link, message: "listo" }));
  assert.equal(handoffs[0]?.to, link);
});
