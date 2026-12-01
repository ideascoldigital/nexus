/**
 * Google Sheets (spec 42), the pure part: spreadsheet ids, A1 ranges, values.
 * The API calls are in services/google-sheets.ts.
 */

import { fileIdOf } from "@/lib/google-drive";

export const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
/** Rows a read returns at most; `next` continues past them. */
export const READ_ROWS = 500;
/** Cells a single write may carry — far above a day's rows, far below the API's limits. */
export const MAX_WRITE_CELLS = 20_000;

export class SheetsInputError extends Error {}

/** A spreadsheet id from an id or any Sheets/Drive link the user pasted. */
export function spreadsheetIdOf(input: string): string {
  try {
    return fileIdOf(input);
  } catch {
    throw new SheetsInputError(`"${input}" is not a spreadsheet id or link`);
  }
}

/**
 * The A1 notation for a tab and an optional range in it. A tab name is always
 * quoted (spaces, dashes and digits otherwise misparse), with ' doubled.
 * No tab: the range alone, which Sheets reads on the first tab.
 */
export function a1(tab: string | undefined, range: string | undefined): string {
  const r = range?.trim();
  const t = tab?.trim();
  if (r && /[!]/.test(r)) return r; // already "Tab!A1:B2"
  if (!t) {
    if (!r) throw new SheetsInputError("say which tab (tab) or which range (range)");
    return r;
  }
  const quoted = `'${t.replace(/'/g, "''")}'`;
  return r ? `${quoted}!${r}` : quoted;
}

/** Rows as Sheets wants them: strings, numbers and booleans; anything else as text. */
export function cleanRows(rows: unknown): (string | number | boolean)[][] {
  if (!Array.isArray(rows) || !rows.length) throw new SheetsInputError("rows must be a list of rows (each a list of cells)");
  let cells = 0;
  const out = rows.map((row, i) => {
    if (!Array.isArray(row)) throw new SheetsInputError(`row ${i + 1} is not a list of cells`);
    cells += row.length;
    return row.map((c) => (c === null || c === undefined ? "" : typeof c === "number" || typeof c === "boolean" || typeof c === "string" ? c : JSON.stringify(c)));
  });
  if (cells > MAX_WRITE_CELLS) throw new SheetsInputError(`too many cells in one write (${cells}); split it`);
  return out;
}

/** One slice of a read: up to READ_ROWS rows from `offset`, and where the next one starts. */
export function sliceRows<T>(values: T[][], offset = 0): { values: T[][]; rows: number; next: number | null } {
  const page = values.slice(offset, offset + READ_ROWS);
  const end = offset + page.length;
  return { values: page, rows: values.length, next: end < values.length ? end : null };
}
