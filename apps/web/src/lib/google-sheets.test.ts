import assert from "node:assert/strict";
import { test } from "node:test";

import { a1, cleanRows, READ_ROWS, SheetsInputError, sliceRows, spreadsheetIdOf } from "./google-sheets";

test("a spreadsheet is named by its id or by the link the user pasted", () => {
  assert.equal(spreadsheetIdOf("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit#gid=0"), "1AbCdEfGhIjKlMn");
  assert.equal(spreadsheetIdOf("1AbCdEfGhIjKlMn"), "1AbCdEfGhIjKlMn");
  assert.throws(() => spreadsheetIdOf("my sheet"), SheetsInputError);
});

test("tab names are quoted for A1, so spaces and quotes cannot break the range", () => {
  assert.equal(a1("Gastos 2026", "A:F"), "'Gastos 2026'!A:F");
  assert.equal(a1("Ana's", undefined), "'Ana''s'");
  assert.equal(a1(undefined, "A1:B2"), "A1:B2");
  assert.equal(a1("ignored", "Hoja1!A1"), "Hoja1!A1");
  assert.throws(() => a1(undefined, undefined), /which tab/);
});

test("rows are lists of plain cells; empty cells stay empty", () => {
  assert.deepEqual(cleanRows([["2026-11-30", "ElevenLabs", 6, null]]), [["2026-11-30", "ElevenLabs", 6, ""]]);
  assert.throws(() => cleanRows([]), /list of rows/);
  assert.throws(() => cleanRows(["a"]), /row 1/);
});

test("long sheets read in slices", () => {
  const values = Array.from({ length: READ_ROWS + 3 }, (_, i) => [String(i)]);
  const first = sliceRows(values);
  assert.equal(first.values.length, READ_ROWS);
  assert.equal(first.next, READ_ROWS);
  const rest = sliceRows(values, first.next!);
  assert.equal(rest.values.length, 3);
  assert.equal(rest.next, null);
});
