/**
 * Google Sheets API on a connected account's token (spec 42): what a
 * spreadsheet has, its values, and adding or changing rows. Values are written
 * as if typed by the user (USER_ENTERED), so "2026-11-30" is a date and "6" a
 * number, the way the sheet's own rows are.
 */

import { a1, cleanRows, sliceRows, SHEETS_API, spreadsheetIdOf } from "@/lib/google-sheets";
import { accessToken, GoogleApiError } from "@/services/google";

async function sheets<T>(
  accountId: string,
  path: string,
  init?: { method?: string; body?: unknown; query?: Record<string, string | undefined> },
): Promise<T> {
  const url = new URL(`${SHEETS_API}${path}`);
  for (const [k, v] of Object.entries(init?.query ?? {})) if (v !== undefined) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: init?.method ?? "GET",
    headers: {
      authorization: `Bearer ${await accessToken(accountId)}`,
      ...(init?.body ? { "content-type": "application/json" } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) {
    const status = res.status === 404 ? 404 : res.status === 400 ? 400 : res.status === 403 ? 403 : 502;
    throw new GoogleApiError(`Google Sheets: ${json.error?.message ?? `HTTP ${res.status}`}`, status);
  }
  return json;
}

type ApiSpreadsheet = {
  spreadsheetId: string;
  spreadsheetUrl?: string;
  properties?: { title?: string };
  sheets?: { properties?: { sheetId?: number; title?: string; gridProperties?: { rowCount?: number; columnCount?: number } } }[];
};

/** The spreadsheet's title, link and tabs. */
export async function sheetInfo(accountId: string, spreadsheet: string) {
  const id = spreadsheetIdOf(spreadsheet);
  const s = await sheets<ApiSpreadsheet>(accountId, `/${id}`, {
    query: { fields: "spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title,gridProperties)" },
  });
  return {
    id: s.spreadsheetId,
    title: s.properties?.title ?? "",
    link: s.spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${id}/edit`,
    tabs: (s.sheets ?? []).map((t) => ({
      title: t.properties?.title ?? "",
      rows: t.properties?.gridProperties?.rowCount ?? 0,
      columns: t.properties?.gridProperties?.columnCount ?? 0,
    })),
  };
}

/** Values of a tab or range as the sheet shows them, in slices (`next`). Row numbers are 1-based. */
export async function readValues(accountId: string, opts: { spreadsheet: string; tab?: string; range?: string; offset?: number }) {
  const id = spreadsheetIdOf(opts.spreadsheet);
  let range: string;
  if (opts.tab || opts.range) range = a1(opts.tab, opts.range);
  else {
    // Neither given: the first tab, whole.
    const first = (await sheetInfo(accountId, id)).tabs[0]?.title;
    if (!first) return { range: "", values: [], rows: 0, next: null, firstRow: 1 };
    range = a1(first, undefined);
  }
  const r = await sheets<{ range?: string; values?: string[][] }>(accountId, `/${id}/values/${encodeURIComponent(range)}`, {
    query: { valueRenderOption: "FORMATTED_VALUE", majorDimension: "ROWS" },
  });
  const offset = opts.offset ?? 0;
  const slice = sliceRows(r.values ?? [], offset);
  return { range: r.range ?? range, ...slice, firstRow: offset + 1 };
}

type UpdateResult = { updatedRange?: string; updatedRows?: number; updatedCells?: number };

/** Adds rows after the last row of the table in that tab or range. Never overwrites. */
export async function appendRows(accountId: string, opts: { spreadsheet: string; tab?: string; range?: string; rows: unknown }) {
  const id = spreadsheetIdOf(opts.spreadsheet);
  const values = cleanRows(opts.rows);
  const range = a1(opts.tab, opts.range);
  const r = await sheets<{ updates?: UpdateResult }>(accountId, `/${id}/values/${encodeURIComponent(range)}:append`, {
    method: "POST",
    query: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
    body: { majorDimension: "ROWS", values },
  });
  return { range: r.updates?.updatedRange ?? range, rows: r.updates?.updatedRows ?? values.length, cells: r.updates?.updatedCells ?? 0 };
}

/** Writes values into a range, replacing what those cells had. */
export async function updateValues(accountId: string, opts: { spreadsheet: string; tab?: string; range: string; rows: unknown }) {
  const id = spreadsheetIdOf(opts.spreadsheet);
  const values = cleanRows(opts.rows);
  const range = a1(opts.tab, opts.range);
  const r = await sheets<UpdateResult>(accountId, `/${id}/values/${encodeURIComponent(range)}`, {
    method: "PUT",
    query: { valueInputOption: "USER_ENTERED" },
    body: { majorDimension: "ROWS", values },
  });
  return { range: r.updatedRange ?? range, rows: r.updatedRows ?? values.length, cells: r.updatedCells ?? 0 };
}
