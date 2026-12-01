# 41 — Google Drive connector: bots and the Nexus chat read and add files

**Status:** built (v1) · 2026-11-30

## Goal

The user's work lives in Drive: the PRD a project starts from, the sheet a
sales bot reports into, the folder a designer drops exports in. Bots reached it
only through their browser and a Google sign-in that does not last (spec 34).
Like Gmail and Calendar, Drive now goes through the API: the user connects once,
Nexus keeps the token, bots and the Nexus chat ask Nexus.

## Shape

- **Same Google app, same account, one more consent** (spec 36's model). `drive`
  joins `GOOGLE_APPS`; an account connected for Gmail or Calendar adds Drive with
  an incremental consent, and the callback refuses a consent with a Drive scope
  unticked. The user's OAuth app needs the **Google Drive API** enabled; the
  setup steps and the Drive page say so.
- **Scopes: read everything, create new.** `drive.readonly` + `drive.file`. Every
  file the account can see can be found, read and downloaded; new files and
  folders can be created. Nothing that exists is edited, moved, renamed or
  deleted (that would need the full `drive` scope — the user chose not to). A
  consequence of `drive.file`: a new file goes into My Drive or a folder Nexus
  created; a folder the user made may refuse it, and the prompts say to fall back
  to My Drive and say where it is.
- **Reading.** Google Docs and Slides export as text, Sheets as CSV (first sheet),
  plain-text files (txt, md, csv, json, …) download as they are. 40 000
  characters per call; `next` continues. PDFs, images and Office files have no
  text here — a bot downloads them instead.
- **Ids.** A bare id or any Drive/Docs link the user pasted (`fileIdOf`). Search
  text is quoted for Drive's query language, so a bot cannot break out of it.
- **Who may use an account.** The account's bot list (spec 34) covers all three
  apps. The Nexus chat is a bot row too, so "All bots" includes it, and a list
  can include or leave out a project's chat like any bot.

## Bots

A `drive` MCP server in the computer (`@nexux/sandbox` `bot-drive.ts`,
dependency-free, written in with each prompt) that holds only the prompt's token
and relays to `POST /api/bots/:id/drive`:

`drive_accounts`, `drive_search`, `drive_read`, `drive_download` (saves the file on
the computer — Google formats as .docx/.xlsx/.pptx —, 25 MB max), `drive_upload`
(reads a file from the computer), `drive_create_file` (text the bot wrote;
`convertTo: document` turns Markdown into a Google Doc), `drive_create_folder`.

Unlike Gmail's and Calendar's, this server touches the computer's disk: download
and upload move bytes (base64 through the relay). `drive` is a reserved MCP name.
The system prompt gets a Drive section when an account is connected for the bot,
and `google-drive` is offered as a connect-app card (spec 35) when it is not.

## The Nexus chat

The same tools minus the two that need a disk: `nexux_drive_accounts`,
`nexux_drive_search`, `nexux_drive_read` (scope `drive:read`),
`nexux_drive_create_folder`, `nexux_drive_create_file` (scope `drive:write`). The
run grant carries the chat's bot id, and `ctx.drive` uses the accounts that bot
may use; an API token has no chat and gets "only available in the Nexus chat".
When no account is connected for it, the chat ends its reply with a
`connect-app` block for `google-drive` and the card connects it in place.

## Where

- `apps/web/src/lib/gmail.ts` — `drive` in `GOOGLE_APPS` / `APP_SCOPES`.
- `apps/web/src/lib/google-drive.ts` — pure: queries, read/download plans, slices, summaries.
- `apps/web/src/services/google-drive.ts` — the Drive API on the account's token.
- `apps/web/src/services/drive-tools.ts` — one dispatcher for both callers: picks the account, logs what it creates.
- `apps/web/src/app/api/bots/[botId]/drive/route.ts` — the bots' relay.
- `packages/mcp/src/tools/drive.ts` — the `nexux_drive_*` tools.
- `apps/web/src/components/vault/google-accounts.tsx`, `lib/connectors.ts` (`google-drive`, `googleAppOf`).

## Not done

- Editing existing files: a Doc's text needs the full scope or the Docs API. A Sheet's cells: done in spec 42 (Google Sheets connector).
- Sharing files or changing permissions.
- Reading every sheet of a spreadsheet (export gives the first; the Sheets API would give all).
- Text out of PDFs and images.
