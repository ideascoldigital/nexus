import { asObject } from "../args";
import { ToolInputError, type NexuxContext, type Scope, type ToolDefinition } from "../types";

/**
 * Gmail and Google Calendar for the Nexus chat (specs 34, 36): the same tools a
 * bot gets in its computer, run as the chat — on the Google accounts whose
 * access list allows it. The arguments are only shaped here (known keys,
 * required ones present); Nexus validates them fully, with the very schema the
 * bots' relays use, and logs what is sent or changed.
 */

type Props = Record<string, { type: string; description?: string; items?: { type: string }; enum?: string[] }>;

function googleTool(def: {
  name: string;
  description: string;
  scope: Scope;
  app: "gmail" | "calendar" | "sheets";
  tool: string;
  properties?: Props;
  required?: string[];
}): ToolDefinition<Record<string, unknown>> {
  const properties = def.properties ?? {};
  return {
    name: def.name,
    description: def.description,
    scope: def.scope,
    inputSchema: { type: "object", properties, ...(def.required ? { required: def.required } : {}), additionalProperties: false },
    parse: (raw) => {
      const o = asObject(raw);
      for (const k of def.required ?? []) {
        if (o[k] === undefined || o[k] === null || o[k] === "") throw new ToolInputError(`\`${k}\` is required`);
      }
      return Object.fromEntries(Object.keys(properties).filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
    },
    run: (ctx: NexuxContext, args) => ctx[def.app]({ ...args, tool: def.tool }),
  };
}

const account = { type: "string", description: "Which connected Google account to use. Leave it out when there is only one." };

// ── Gmail ────────────────────────────────────────────────────────────────

const mail: Props = {
  account,
  to: { type: "string", description: "Comma-separated addresses" },
  cc: { type: "string" },
  bcc: { type: "string" },
  subject: { type: "string" },
  body: { type: "string", description: "Plain text" },
  threadId: { type: "string", description: "To reply in that conversation" },
  attachments: {
    type: "array",
    items: { type: "string" },
    description: "Files to attach: full paths of files on this computer (a PDF, an image, a spreadsheet…), up to 10 and about 18 MB in all",
  },
};

const GMAIL = [
  googleTool({
    name: "nexux_gmail_accounts",
    description: "The Gmail addresses this chat may use. Empty: Gmail is not connected for it.",
    scope: "gmail:read",
    app: "gmail",
    tool: "accounts",
  }),
  googleTool({
    name: "nexux_gmail_search",
    description:
      "Search the mailbox with Gmail's own syntax (from:ana@x.com, to:, subject:, is:unread, newer_than:7d, in:sent, has:attachment…). Returns sender, subject, date, snippet and the ids to read.",
    scope: "gmail:read",
    app: "gmail",
    tool: "search",
    properties: { account, query: { type: "string" }, max: { type: "number", description: "1–25, default 10" } },
    required: ["query"],
  }),
  googleTool({
    name: "nexux_gmail_read",
    description: "Read a whole conversation (threadId) or one message (messageId), with the text of each email.",
    scope: "gmail:read",
    app: "gmail",
    tool: "read",
    properties: { account, threadId: { type: "string" }, messageId: { type: "string" } },
  }),
  googleTool({
    name: "nexux_gmail_attachment",
    description:
      "Save an email's attachment (a PDF invoice, an image, a spreadsheet…) as a file on this computer, up to 25 MB, and return its path — then open it with Read. " +
      "messageId is the email's id from nexux_gmail_search or nexux_gmail_read (each message in a thread has its own); filename is one of the attachments nexux_gmail_read lists, and can be left out when there is only one.",
    scope: "gmail:read",
    app: "gmail",
    tool: "attachment",
    properties: { account, messageId: { type: "string" }, filename: { type: "string" } },
    required: ["messageId"],
  }),
  googleTool({
    name: "nexux_gmail_draft",
    description: "Save an email as a draft in the user's Gmail, with files attached if given. With threadId it is a reply in that conversation.",
    scope: "gmail:write",
    app: "gmail",
    tool: "draft",
    properties: mail,
    required: ["to"],
  }),
  googleTool({
    name: "nexux_gmail_send",
    description:
      "Send an email from the user's Gmail, right now — it cannot be undone. Only when the user asked for this email to be sent. Files go in attachments (full paths). With threadId it is a reply in that conversation.",
    scope: "gmail:write",
    app: "gmail",
    tool: "send",
    properties: mail,
    required: ["to"],
  }),
];

// ── Google Calendar ──────────────────────────────────────────────────────

const instant = (what: string) => ({ type: "string", description: `${what}: date and time with an offset, e.g. 2026-11-24T00:00:00-05:00` });
const calendarId = { type: "string", description: "A calendar id from nexux_calendar_calendars. Leave it out for the user's main calendar." };
const event: Props = {
  summary: { type: "string", description: "The event's title" },
  start: { type: "string", description: "2026-11-24T10:00 (in the user's time zone unless timeZone is given), with an offset like 2026-11-24T10:00:00-05:00, or 2026-11-24 for an all-day event" },
  end: { type: "string", description: "Same format as start. For an all-day event it is the day after the last day, and can be left out for a single day" },
  timeZone: { type: "string", description: "IANA name (America/Bogota) for times written without an offset. Defaults to the user's" },
  description: { type: "string" },
  location: { type: "string" },
  attendees: { type: "string", description: "Comma-separated email addresses of guests the user named. The full guest list: on an update it replaces the old one" },
  meet: { type: "boolean", description: "Add a Google Meet link" },
  notify: { type: "boolean", description: "Email the guests about it. Only when the user asked for invitations to go out. Default false" },
};

const CALENDAR = [
  googleTool({
    name: "nexux_calendar_accounts",
    description: "The Google accounts whose calendars this chat may use. Empty: Calendar is not connected for it.",
    scope: "calendar:read",
    app: "calendar",
    tool: "accounts",
  }),
  googleTool({
    name: "nexux_calendar_calendars",
    description: "The calendars of an account (main, shared, subscribed) with their ids and whether events can be added.",
    scope: "calendar:read",
    app: "calendar",
    tool: "calendars",
    properties: { account },
  }),
  googleTool({
    name: "nexux_calendar_events",
    description: "Events between two instants, in order, recurring events expanded. Optional text search. Use it to read the agenda.",
    scope: "calendar:read",
    app: "calendar",
    tool: "events",
    properties: {
      account,
      calendarId,
      timeMin: instant("From"),
      timeMax: instant("Until"),
      query: { type: "string", description: "Matched against title, description, location and guests" },
      max: { type: "number", description: "1–100, default 50" },
    },
    required: ["timeMin", "timeMax"],
  }),
  googleTool({
    name: "nexux_calendar_get_event",
    description: "One event in full, with its whole description and guest list.",
    scope: "calendar:read",
    app: "calendar",
    tool: "get_event",
    properties: { account, calendarId, eventId: { type: "string" } },
    required: ["eventId"],
  }),
  googleTool({
    name: "nexux_calendar_freebusy",
    description: "Busy blocks between two instants, for the user's calendar or others' (emails or calendar ids) — to find a free slot.",
    scope: "calendar:read",
    app: "calendar",
    tool: "freebusy",
    properties: {
      account,
      timeMin: instant("From"),
      timeMax: instant("Until"),
      calendars: { type: "array", items: { type: "string" }, description: "Default: the user's main calendar" },
    },
    required: ["timeMin", "timeMax"],
  }),
  googleTool({
    name: "nexux_calendar_create_event",
    description: "Create an event. Guests are added to it; they are emailed only with notify: true.",
    scope: "calendar:write",
    app: "calendar",
    tool: "create_event",
    properties: { account, calendarId, ...event },
    required: ["summary", "start"],
  }),
  googleTool({
    name: "nexux_calendar_update_event",
    description: "Change an event: only the fields given. To move it give both start and end.",
    scope: "calendar:write",
    app: "calendar",
    tool: "update_event",
    properties: { account, calendarId, eventId: { type: "string" }, ...event },
    required: ["eventId"],
  }),
  googleTool({
    name: "nexux_calendar_delete_event",
    description: "Delete (cancel) an event. Only when the user asked for it. notify: true emails the guests that it was cancelled.",
    scope: "calendar:write",
    app: "calendar",
    tool: "delete_event",
    properties: { account, calendarId, eventId: { type: "string" }, notify: event.notify! },
    required: ["eventId"],
  }),
];

// ── Google Sheets ────────────────────────────────────────────────────────

const spreadsheet = { type: "string", description: "The spreadsheet's id or link (docs.google.com/spreadsheets/…), or an id from nexux_drive_search" };
const tab = { type: "string", description: "The tab's name, e.g. Gastos 2026. Leave it out for the first tab" };
const rows = {
  type: "array",
  items: { type: "array" },
  description: "Rows, each a list of cells in column order. Write values as you would type them: 2026-11-30, 6.00, =SUM(B2:B9)",
};

const SHEETS = [
  googleTool({
    name: "nexux_sheets_accounts",
    description: "The Google accounts whose spreadsheets this chat may use. Empty: Google Sheets is not connected for it.",
    scope: "sheets:read",
    app: "sheets",
    tool: "accounts",
  }),
  googleTool({
    name: "nexux_sheets_info",
    description: "A spreadsheet's title, link and tabs (with their sizes). Start here to learn the tab names.",
    scope: "sheets:read",
    app: "sheets",
    tool: "info",
    properties: { account, spreadsheet },
    required: ["spreadsheet"],
  }),
  googleTool({
    name: "nexux_sheets_read",
    description:
      "Read values as the sheet shows them: a whole tab, or a range (A1:F50). Long tabs come in parts — call again with offset = next until next is null. firstRow is the sheet row of the first value.",
    scope: "sheets:read",
    app: "sheets",
    tool: "read",
    properties: { account, spreadsheet, tab, range: { type: "string", description: "e.g. A1:F50, or A:F" }, offset: { type: "number" } },
    required: ["spreadsheet"],
  }),
  googleTool({
    name: "nexux_sheets_append",
    description:
      "Add rows after the last row of the table in a tab, matching its columns. Never overwrites. Read the header row first so each cell lands in the right column.",
    scope: "sheets:write",
    app: "sheets",
    tool: "append",
    properties: { account, spreadsheet, tab, range: { type: "string", description: "Optional: the table's columns, e.g. A:F" }, rows },
    required: ["spreadsheet", "rows"],
  }),
  googleTool({
    name: "nexux_sheets_update",
    description: "Write values into a range, replacing what those cells had. Only for cells the user asked to change.",
    scope: "sheets:write",
    app: "sheets",
    tool: "update",
    properties: { account, spreadsheet, tab, range: { type: "string", description: "The top-left cell or the range, e.g. B7 or B7:D7" }, rows },
    required: ["spreadsheet", "range", "rows"],
  }),
];

export const GOOGLE_TOOLS = [...GMAIL, ...CALENDAR, ...SHEETS];
