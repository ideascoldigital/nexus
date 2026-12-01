# 42 — Google Sheets connector: bots and the Nexus chat keep spreadsheets up to date

**Status:** built (v1) · 2026-12-01

## Goal

Drive (spec 41) reads every file but, with `drive.file`, changes only files
Nexus created. So a bot asked to log two expenses in "Ideascol - Registro de
gastos 2026" had two bad options: sign in to Google in its browser, or create a
copy for the user to merge by hand. Sheets fixes that: rows go into the user's
own spreadsheet.

## Shape

- **Same Google app, same account, one more consent** (specs 36 and 41).
  `sheets` joins `GOOGLE_APPS` with the `spreadsheets` scope: read and write the
  values of every spreadsheet the account can open. The user's OAuth app needs
  the **Google Sheets API** enabled; the setup steps and the Sheets page say so.
- **Tools.** `info` (title, link, tabs), `read` (values as shown, 500 rows per
  call, `next` continues), `append` (after the table's last row, never
  overwriting), `update` (a range, replacing those cells). No tool deletes
  rows, tabs or files.
- **Values are typed like a user would type them** (`USER_ENTERED`): `2026-11-30`
  is a date, `6.00` a number, `=SUM(…)` a formula, so new rows match old ones.
- **Ranges.** A tab plus an optional A1 range; the tab name is always quoted
  (`'Gastos 2026'!A:F`). A spreadsheet is named by its id or any Sheets/Drive link.
- **Who may use an account.** The account's bot list covers all four apps. The
  Nexus chat is a bot row too.

## Bots

A `sheets` MCP server in the computer (`@nexux/sandbox` `bot-sheets.ts`,
dependency-free, written with each prompt) holding only the prompt's token,
relaying to `POST /api/bots/:id/sheets`: `sheets_accounts`, `sheets_info`,
`sheets_read`, `sheets_append`, `sheets_update`. The system prompt gets a Sheets
section when an account is connected. Without one, the Drive section tells the bot to
offer the `google-sheets` connect card (spec 35) instead of a copy.

## The Nexus chat

The same five tools as `nexux_sheets_*` (scopes `sheets:read`, `sheets:write`),
run as the chat's bot through `ctx.sheets`.

## Where

- `apps/web/src/lib/gmail.ts` — `sheets` in `GOOGLE_APPS` / `APP_SCOPES`.
- `apps/web/src/lib/google-sheets.ts` — pure: ids, A1, rows, slices.
- `apps/web/src/services/google-sheets.ts` — the Sheets API on the account's token.
- `apps/web/src/services/sheets-tools.ts` — one dispatcher for both callers; logs every write.
- `apps/web/src/app/api/bots/[botId]/sheets/route.ts` — the bots' relay.
- `packages/mcp/src/tools/google.ts` — the `nexux_sheets_*` tools.

## Not done

- Formatting, new tabs, sorting, charts (the batchUpdate API).
- Deleting rows or clearing ranges.
