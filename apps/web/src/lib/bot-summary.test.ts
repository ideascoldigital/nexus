import assert from "node:assert/strict";
import { test } from "node:test";

import { botAbout } from "./bot-summary";

test("a bot's role is what it is about", () => {
  assert.equal(botAbout({ role: " Revisa explee.com cada 15 minutos ", instructions: "x" }), "Revisa explee.com cada 15 minutos");
});

test("a role Nexus wrote itself says nothing, so the instructions speak", () => {
  assert.equal(botAbout({ role: "Project", instructions: "" }), null);
  assert.equal(botAbout({ role: "Project", instructions: "# Reglas\n\n- Usa staging\n- No toques prod" }), "Reglas Usa staging No toques prod");
  assert.equal(botAbout({ role: null, instructions: null }), null);
});

test("long instructions are cut at a word", () => {
  const about = botAbout({ instructions: "palabra ".repeat(100) }, 50)!;
  assert.ok(about.endsWith("…"));
  assert.ok(about.length <= 51);
  assert.ok(!about.includes("palabr…"));
});
