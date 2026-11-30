import { asObject, optionalEnum, optionalInt, optionalString, requiredString } from "../args";
import { ToolInputError, type ToolDefinition } from "../types";

/**
 * Google Drive for the Nexus chat (spec 41): the same tools a bot gets in its
 * computer, minus the two that need a disk (download, upload). They run as
 * the chat — on the Google accounts whose access list allows it — through the
 * context's `drive`, which also logs every file created.
 */

const KINDS = ["folder", "document", "spreadsheet", "presentation", "pdf", "image"] as const;
const FORMATS = ["document", "spreadsheet", "presentation"] as const;

const account = {
  type: "string",
  description: "Which connected Google account to use. Leave it out when there is only one.",
};
const folderId = {
  type: "string",
  description: "A folder id from nexux_drive_search (kind: folder) or a folder link. Leave it out for My Drive.",
};

export const driveAccounts: ToolDefinition<Record<string, never>> = {
  name: "nexux_drive_accounts",
  description: "The Google accounts whose Drive this chat may use. Empty: Drive is not connected for it.",
  scope: "drive:read",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  parse: () => ({}) as Record<string, never>,
  run: (ctx) => ctx.drive({ tool: "accounts" }),
};

export const driveSearch: ToolDefinition<{ account?: string; query?: string; kind?: (typeof KINDS)[number]; folderId?: string; max?: number }> = {
  name: "nexux_drive_search",
  description:
    "Find files and folders in Google Drive by words in their name or content (newest first when there are no words). " +
    "Returns ids, kinds, owners and links.",
  scope: "drive:read",
  inputSchema: {
    type: "object",
    properties: {
      account,
      query: { type: "string", description: "Words in the name or the content." },
      kind: { type: "string", enum: [...KINDS] },
      folderId: { type: "string", description: "Only what is directly inside this folder." },
      max: { type: "number", description: "1–100, default 25." },
    },
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    return {
      account: optionalString(o, "account"),
      query: optionalString(o, "query"),
      kind: optionalEnum(o, "kind", KINDS),
      folderId: optionalString(o, "folderId"),
      max: optionalInt(o, "max", { min: 1, max: 100 }),
    };
  },
  run: (ctx, args) => ctx.drive({ tool: "search", ...args }),
};

export const driveRead: ToolDefinition<{ account?: string; fileId: string; offset?: number }> = {
  name: "nexux_drive_read",
  description:
    "Read a Drive file as text: Google Docs and Slides as text, Sheets as CSV (first sheet), and plain-text files. " +
    "Long files come in parts — call again with offset = next until next is null. PDFs, images and Office files cannot be read here.",
  scope: "drive:read",
  inputSchema: {
    type: "object",
    properties: {
      account,
      fileId: { type: "string", description: "A file id from nexux_drive_search, or a Drive / Docs link." },
      offset: { type: "number" },
    },
    required: ["fileId"],
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    return {
      account: optionalString(o, "account"),
      fileId: requiredString(o, "fileId"),
      offset: optionalInt(o, "offset", { min: 0, max: Number.MAX_SAFE_INTEGER }),
    };
  },
  run: (ctx, args) => ctx.drive({ tool: "read", ...args }),
};

export const driveCreateFolder: ToolDefinition<{ account?: string; name: string; parentId?: string }> = {
  name: "nexux_drive_create_folder",
  description: "Create a new folder in Google Drive.",
  scope: "drive:write",
  inputSchema: {
    type: "object",
    properties: { account, name: { type: "string" }, parentId: folderId },
    required: ["name"],
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    return { account: optionalString(o, "account"), name: requiredString(o, "name"), parentId: optionalString(o, "parentId") };
  },
  run: (ctx, args) => ctx.drive({ tool: "create_folder", ...args }),
};

export const driveCreateFile: ToolDefinition<{
  account?: string;
  name: string;
  content: string;
  folderId?: string;
  convertTo?: (typeof FORMATS)[number];
  description?: string;
}> = {
  name: "nexux_drive_create_file",
  description:
    "Create a new file in Google Drive from text you write (Markdown, CSV, plain text…). With convertTo: document, " +
    "Markdown becomes a formatted Google Doc; with spreadsheet, CSV becomes a Google Sheet. Existing files are never changed.",
  scope: "drive:write",
  inputSchema: {
    type: "object",
    properties: {
      account,
      name: { type: "string", description: "e.g. PRD.md, budget.csv" },
      content: { type: "string" },
      folderId,
      convertTo: { type: "string", enum: [...FORMATS] },
      description: { type: "string" },
    },
    required: ["name", "content"],
    additionalProperties: false,
  },
  parse: (raw) => {
    const o = asObject(raw);
    // The content as written: whitespace is part of a file.
    if (typeof o.content !== "string") throw new ToolInputError("`content` is required and must be a string");
    return {
      account: optionalString(o, "account"),
      name: requiredString(o, "name"),
      content: o.content,
      folderId: optionalString(o, "folderId"),
      convertTo: optionalEnum(o, "convertTo", FORMATS),
      description: optionalString(o, "description"),
    };
  },
  run: (ctx, args) => ctx.drive({ tool: "create_file", ...args }),
};

export const DRIVE_TOOLS = [driveAccounts, driveSearch, driveRead, driveCreateFolder, driveCreateFile];
