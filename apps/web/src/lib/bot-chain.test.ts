import assert from "node:assert/strict";
import { test } from "node:test";

import { chainNote, handoffHop, leadChainNote, liveChain, nextInChain } from "./bot-chain";
import { MAX_HANDOFF_HOPS, parseHandoffBlocks } from "./bot-handoffs";

const CHAIN = ["Explorador", "Redactor", "Revisor", "Enviador"];

test("each bot knows who comes after it; the last one and outsiders have no one", () => {
  assert.equal(nextInChain(CHAIN, "Redactor"), "Revisor");
  assert.equal(nextInChain(CHAIN, "Enviador"), null);
  assert.equal(nextInChain(CHAIN, "Resumen diario"), null);
});

test("a deleted bot is skipped, and one bot alone is no chain", () => {
  assert.deepEqual(liveChain(CHAIN, ["Explorador", "Redactor", "Enviador", "Otro"]), ["Explorador", "Redactor", "Enviador"]);
  assert.deepEqual(liveChain(CHAIN, ["Enviador"]), []);
  assert.deepEqual(liveChain(undefined, CHAIN), []);
});

test("the reminder carries a handoff block Nexus can deliver, and says when not to", () => {
  const note = chainNote(CHAIN, "Redactor")!;
  assert.equal(parseHandoffBlocks(note).handoffs[0]?.to, "Revisor");
  assert.match(note, /If nothing is ready, or you are waiting for the user, don't send it/);
  assert.equal(chainNote(CHAIN, "Enviador"), null);
  assert.equal(chainNote([], "Redactor"), null);
});

test("the team's chat starts the chain at its first bot, or offers to set one", () => {
  assert.match(leadChainNote(CHAIN), /message only the first one that has something to do now/);
  assert.match(leadChainNote([]), /no work order set/);
});

test("going forward spends no hop; going back does, so a loop still ends", () => {
  let hop = 1;
  for (const [i, name] of CHAIN.slice(0, -1).entries()) hop = handoffHop(hop + 1, CHAIN, name, CHAIN[i + 1]!);
  assert.equal(hop, 1, "the whole chain fits");
  // Revisor sends it back to Redactor, over and over.
  let rounds = 0;
  while (hop <= MAX_HANDOFF_HOPS) {
    hop = handoffHop(hop + 1, CHAIN, "Revisor", "Redactor");
    hop = handoffHop(hop + 1, CHAIN, "Redactor", "Revisor");
    assert.ok(++rounds < 10);
  }
  assert.equal(rounds, MAX_HANDOFF_HOPS);
});
