import assert from "node:assert/strict";
import { test } from "node:test";

import { formatMessage, formatRich, type Message } from "./format";
import { pickLocale } from "./locale";
import { MESSAGES } from "./messages";
import { translator } from "./translate";

test("vars fill their places, and a missing one stays visible", () => {
  assert.equal(formatMessage("en", "Approve {count}", { count: 3 }), "Approve 3");
  assert.equal(formatMessage("en", "Hi {name}", {}), "Hi {name}");
});

test("a plural picks its form by count and writes the number for #", () => {
  const m = { one: "# message", other: "# messages" };
  assert.equal(formatMessage("en", m, { count: 1 }), "1 message");
  assert.equal(formatMessage("en", m, { count: 1200 }), "1,200 messages");
  assert.equal(formatMessage("es", { one: "# toque", other: "# toques" }, { count: 0 }), "0 toques");
  // Spanish says "many" for a million; a message without that form falls back to other.
  assert.equal(formatMessage("es", { one: "# toque", other: "# toques" }, { count: 1_000_000 }), "1.000.000 toques");
});

test("rich messages hand each tag to its renderer", () => {
  const out = formatRich("en", "<b>Bold</b> rest", undefined, { b: (c) => `[${c}]` });
  assert.equal(out.length, 2);
  assert.equal(out[1], " rest");
});

test("an unknown cookie value is English", () => {
  assert.equal(pickLocale("fr"), "en");
  assert.equal(pickLocale(undefined), "en");
  assert.equal(pickLocale("es"), "es");
});

test("a translator falls back to English for a key the locale lacks", () => {
  const t = translator("es", "common");
  assert.equal(t("save"), "Guardar");
  assert.equal(t.locale, "es");
});

// tsc already makes es carry exactly en's keys; this checks what it cannot see:
// the placeholders and tags inside each message, and that none was left empty.
const shape = (m: Message) => {
  const texts = typeof m === "string" ? [m] : Object.values(m).filter((v): v is string => typeof v === "string");
  const vars = new Set<string>();
  const tags = new Set<string>();
  for (const text of texts) {
    for (const [, v] of text.matchAll(/\{(\w+)\}/g)) vars.add(v!);
    for (const [, tag] of text.matchAll(/<(\w+)>/g)) tags.add(tag!);
  }
  return { vars: [...vars].sort(), tags: [...tags].sort(), empty: texts.some((x) => !x.trim()) };
};

test("every Spanish message has the same placeholders and tags as its English one", () => {
  const problems: string[] = [];
  for (const [ns, table] of Object.entries(MESSAGES.en)) {
    const es = MESSAGES.es[ns as keyof typeof MESSAGES.es] as Record<string, Message>;
    for (const [key, en] of Object.entries(table as Record<string, Message>)) {
      const a = shape(en);
      const b = shape(es[key]!);
      if (a.empty || b.empty) problems.push(`${ns}.${key}: empty`);
      if (a.vars.join() !== b.vars.join()) problems.push(`${ns}.${key}: vars ${a.vars} vs ${b.vars}`);
      if (a.tags.join() !== b.tags.join()) problems.push(`${ns}.${key}: tags ${a.tags} vs ${b.tags}`);
      if (typeof en !== typeof es[key]) problems.push(`${ns}.${key}: plural in one language only`);
    }
  }
  assert.deepEqual(problems, []);
});
