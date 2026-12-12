// The connectors catalog (spec 35): apps a user connects once and their bots
// then use as tools — an MCP server Nexus adds to each bot's computer on every
// prompt, next to the browser. Gmail (spec 34) and Google Calendar (spec 36)
// are built into Nexus;
// the rest are the apps' own MCP servers, run in the computer (npx) or reached
// over HTTP, with the token the user pasted. What the user typed is sealed in
// the Connector row; this file only describes the entries and turns typed
// values into a server definition. Pure and client-safe.

import type { BotMcpServers } from "@/lib/bot-mcp";
import type { GoogleApp } from "@/lib/gmail";
import { normalizeDbUri } from "@/lib/db-uri";
import { AGENT_LANGUAGES, CALLS_CONNECTOR_ID, digits } from "@/lib/elevenlabs-calls";
import { renderWhatsappMcpScript, SIMPLIFYBOT_API_URL } from "@/lib/whatsapp-mcp";

export type ConnectorCategory = "Communication" | "Productivity" | "Developer" | "Data" | "Sales" | "Payments" | "Search";

export const CONNECTOR_CATEGORIES: ConnectorCategory[] = [
  "Communication",
  "Productivity",
  "Developer",
  "Data",
  "Sales",
  "Payments",
  "Search",
];

export type ConnectorField = {
  key: string;
  label: string;
  /** secret: a token, never sent back to the browser. toggle: on/off. */
  type: "text" | "secret" | "toggle" | "select";
  /** For a select: the choices (the value is stored). */
  options?: { value: string; label: string }[];
  /** For a select: choices read at runtime instead (the voices of the ElevenLabs account). */
  optionsFrom?: "elevenlabs-voices";
  placeholder?: string;
  optional?: boolean;
  /** For a toggle: on unless the user turns it off. */
  defaultOn?: boolean;
  help?: string;
  /** A sanity check on what was pasted (not proof that it works). */
  pattern?: RegExp;
  /** Clean up what was pasted before it is checked and used. */
  normalize?: (v: string) => string;
};

export type ConnectorDef = {
  id: string;
  name: string;
  category: ConnectorCategory;
  /** One line under the name: what bots can do with it. */
  tagline: string;
  /**
   * Built into Nexus with its own setup (Gmail, Calendar), an MCP server built
   * from the fields, or a setting Nexus itself uses (calls when a bot
   * finishes): stored and shown like an app, never handed to a bot.
   */
  kind: "native" | "mcp" | "alert";
  /** How to get what the fields ask for, step by step. */
  steps?: { text: string; url?: string; label?: string }[];
  fields: ConnectorField[];
  server?: (v: Record<string, string>) => Record<string, unknown>;
  /** A check across fields, after each one passed its own. */
  validate?: (v: Record<string, string>) => string | null;
};

const on = (v: string | undefined) => v === "true";

export const CONNECTORS: ConnectorDef[] = [
  {
    id: "gmail",
    name: "Gmail",
    category: "Communication",
    tagline: "Search, read, draft and send email",
    kind: "native",
    fields: [],
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    category: "Productivity",
    tagline: "Read the agenda, find free time, schedule and move events",
    kind: "native",
    fields: [],
  },
  {
    id: "google-drive",
    name: "Google Drive",
    category: "Productivity",
    tagline: "Find and read Docs, Sheets and files; upload and create new ones",
    kind: "native",
    fields: [],
  },
  {
    id: "google-sheets",
    name: "Google Sheets",
    category: "Productivity",
    tagline: "Read your spreadsheets, add rows and update cells",
    kind: "native",
    fields: [],
  },
  {
    id: "whatsapp",
    name: "WhatsApp (Simplifybot)",
    category: "Communication",
    tagline: "Bots send WhatsApp messages and read conversations, and Nexus messages you — through simplifybot.co",
    kind: "mcp",
    steps: [
      { text: "In Simplifybot, open Settings → API keys and create a key", url: "https://simplifybot.co", label: "simplifybot.co" },
      { text: "Give it templates:read, messages:send, contacts:read, conversations:read and whatsapp:read" },
      { text: "Bots write plain text; WhatsApp only delivers Meta-approved templates, so Nexus picks the approved one that fits (a utility template whose body is just {{1}} fits anything)" },
    ],
    fields: [
      { key: "token", label: "API key", type: "secret", placeholder: "sbk_…", pattern: /^sbk_/ },
      {
        key: "apiUrl",
        label: "API URL",
        type: "text",
        optional: true,
        placeholder: SIMPLIFYBOT_API_URL,
        help: "Leave empty for simplifybot.co",
        pattern: /^https:\/\/\S+$/,
      },
      {
        key: "notifyTo",
        label: "Message me at",
        type: "text",
        optional: true,
        placeholder: "+57 300 123 4567",
        normalize: (v) => `+${digits(v)}`,
        pattern: /^\+\d{8,15}$/,
        help: "Your WhatsApp: Nexus writes to you when a bot finishes, needs you or fails. Empty: no messages",
      },
      { key: "notifyLanguage", label: "Language of the messages", type: "text", optional: true, placeholder: "es", pattern: /^[a-z]{2}(_[A-Z]{2})?$/ },
      {
        key: "notifyTemplate",
        label: "Template for them",
        type: "text",
        optional: true,
        placeholder: "Chosen for you",
        help: "Nexus picks the approved template that fits; name one only to force it",
      },
      {
        key: "minMinutes",
        label: "Only for tasks longer than (minutes)",
        type: "text",
        optional: true,
        placeholder: "2",
        pattern: /^\d{1,3}$/,
      },
      { key: "onFinished", label: "Message me when a task finishes", type: "toggle", defaultOn: true },
      { key: "onNeedsInput", label: "… when a bot needs my help", type: "toggle", defaultOn: true },
      { key: "onFailed", label: "… when a task fails", type: "toggle", defaultOn: true },
    ],
    server: (v) => ({
      command: "node",
      args: ["-e", renderWhatsappMcpScript()],
      env: { SIMPLIFYBOT_API_KEY: v.token, ...(v.apiUrl ? { SIMPLIFYBOT_API_URL: v.apiUrl } : {}) },
    }),
  },
  {
    id: CALLS_CONNECTOR_ID,
    name: "Calls (ElevenLabs)",
    category: "Communication",
    tagline: "A voice agent calls your phone when a bot finishes, needs you or fails",
    kind: "alert",
    steps: [
      { text: "In ElevenLabs, import a phone number to call from (Twilio or a SIP trunk) under Agents → Phone Numbers", url: "https://elevenlabs.io/app/agents/phone-numbers", label: "Phone Numbers" },
      { text: "Create an API key with access to Agents (ElevenLabs Agents: write) and Voices (read)", url: "https://elevenlabs.io/app/settings/api-keys", label: "API keys" },
      { text: "Paste it and your number. Nexus makes one voice agent per bot you choose below and calls from that number — nothing else to set up" },
    ],
    fields: [
      { key: "apiKey", label: "ElevenLabs API key", type: "secret", placeholder: "sk_…" },
      {
        key: "toNumber",
        label: "Your phone number",
        type: "text",
        placeholder: "+57 300 123 4567",
        normalize: (v) => `+${digits(v)}`,
        pattern: /^\+\d{8,15}$/,
      },
      { key: "language", label: "Language", type: "select", optional: true, options: AGENT_LANGUAGES, placeholder: "Español", help: "What the agents speak" },
      {
        key: "voiceId",
        label: "Voice",
        type: "select",
        optional: true,
        optionsFrom: "elevenlabs-voices",
        placeholder: "ElevenLabs' default voice",
        help: "Your voices and ElevenLabs' library in the language above — filter by accent, ▶ to hear one. A library voice is added to your account",
      },
      {
        key: "phoneNumberId",
        label: "Call from (phone number ID)",
        type: "text",
        optional: true,
        placeholder: "The first number in ElevenLabs",
        help: "Only when ElevenLabs has several numbers: phnum_… or the number itself",
      },
      {
        key: "dialPrefix",
        label: "Dial prefix (SIP trunk)",
        type: "text",
        optional: true,
        placeholder: "None",
        pattern: /^\d{1,8}$/,
        help: "Only when your SIP provider dials with a prefix and no \"+\" — e.g. 2528 for LIWA: it calls 2528 57 300…",
      },
      {
        key: "minMinutes",
        label: "Only for tasks longer than (minutes)",
        type: "text",
        optional: true,
        placeholder: "2",
        pattern: /^\d{1,3}$/,
        help: "Quick replies are read in the chat. 0 calls for every one. Calls are at least 3 minutes apart.",
      },
      { key: "onFinished", label: "When a task finishes", type: "toggle", defaultOn: true },
      { key: "onNeedsInput", label: "When a bot needs your help", type: "toggle", defaultOn: true },
      { key: "onFailed", label: "When a task fails", type: "toggle", defaultOn: true },
    ],
  },
  {
    id: "slack",
    name: "Slack",
    category: "Communication",
    tagline: "Read channels, post messages and replies",
    kind: "mcp",
    steps: [
      { text: "Create a Slack app for your workspace", url: "https://api.slack.com/apps?new_app=1", label: "api.slack.com/apps" },
      { text: "Under OAuth & Permissions, add the bot scopes channels:history, channels:read, chat:write, reactions:write, users:read and install the app" },
      { text: "Copy the Bot User OAuth Token (xoxb-…) and your workspace's Team ID (starts with T)" },
      { text: "Invite the app to the channels your bots should see" },
    ],
    fields: [
      { key: "token", label: "Bot token", type: "secret", placeholder: "xoxb-…", pattern: /^xoxb-/ },
      { key: "teamId", label: "Team ID", type: "text", placeholder: "T01234567", pattern: /^T[A-Z0-9]+$/ },
    ],
    server: (v) => ({
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-slack"],
      env: { SLACK_BOT_TOKEN: v.token, SLACK_TEAM_ID: v.teamId },
    }),
  },
  {
    id: "notion",
    name: "Notion",
    category: "Productivity",
    tagline: "Search, read and edit pages and databases",
    kind: "mcp",
    steps: [
      { text: "Create an internal integration", url: "https://www.notion.so/profile/integrations", label: "notion.so/profile/integrations" },
      { text: "Copy its Internal Integration Secret" },
      { text: "In Notion, share the pages your bots should see with the integration (••• → Connections)" },
    ],
    fields: [{ key: "token", label: "Integration secret", type: "secret", placeholder: "ntn_…" }],
    server: (v) => ({ command: "npx", args: ["-y", "@notionhq/notion-mcp-server"], env: { NOTION_TOKEN: v.token } }),
  },
  {
    id: "airtable",
    name: "Airtable",
    category: "Productivity",
    tagline: "Read and update bases, tables and records",
    kind: "mcp",
    steps: [
      { text: "Create a personal access token", url: "https://airtable.com/create/tokens", label: "airtable.com/create/tokens" },
      { text: "Give it data.records:read (and :write to let bots edit), schema.bases:read, and the bases bots may use" },
    ],
    fields: [{ key: "token", label: "Personal access token", type: "secret", placeholder: "pat…", pattern: /^pat/ }],
    server: (v) => ({ command: "npx", args: ["-y", "airtable-mcp-server"], env: { AIRTABLE_API_KEY: v.token } }),
  },
  {
    id: "github",
    name: "GitHub",
    category: "Developer",
    tagline: "Issues, pull requests, code and repositories",
    kind: "mcp",
    steps: [
      { text: "Create a fine-grained personal access token", url: "https://github.com/settings/personal-access-tokens/new", label: "github.com/settings/tokens" },
      { text: "Pick the repositories bots may use and the permissions they need (Issues, Pull requests, Contents)" },
    ],
    fields: [
      { key: "token", label: "Personal access token", type: "secret", placeholder: "github_pat_…", pattern: /^(github_pat_|ghp_)/ },
      { key: "readOnly", label: "Read only", type: "toggle", defaultOn: true, help: "Bots can look but not create or change anything" },
    ],
    server: (v) => ({
      type: "http",
      url: "https://api.githubcopilot.com/mcp/",
      headers: { Authorization: `Bearer ${v.token}`, ...(on(v.readOnly) ? { "X-MCP-Readonly": "true" } : {}) },
    }),
  },
  {
    id: "mongodb",
    name: "MongoDB",
    category: "Data",
    tagline: "Query collections in your Atlas or MongoDB database",
    kind: "mcp",
    steps: [
      { text: "In Atlas → Database Access, create a database user with the read-only role (readAnyDatabase)", url: "https://cloud.mongodb.com", label: "cloud.mongodb.com" },
      { text: "In Network Access, allow your network's IP — bots' computers go out through this Mac" },
      { text: "Copy the connection string (Connect → Drivers) with that user's password in it" },
    ],
    fields: [
      { key: "uri", label: "Connection string", type: "secret", placeholder: "mongodb+srv://user:password@cluster…", pattern: /^mongodb(\+srv)?:\/\//, normalize: normalizeDbUri },
      { key: "readOnly", label: "Read only", type: "toggle", defaultOn: true, help: "Bots can query but never insert, update or delete" },
    ],
    server: (v) => ({
      command: "npx",
      args: ["-y", "mongodb-mcp-server", ...(on(v.readOnly) ? ["--readOnly"] : [])],
      env: { MDB_MCP_CONNECTION_STRING: v.uri },
    }),
  },
  {
    id: "postgres",
    name: "PostgreSQL",
    category: "Data",
    tagline: "Read-only SQL queries on a Postgres database",
    kind: "mcp",
    steps: [{ text: "Create a database role with read-only access and paste its connection string" }],
    fields: [{ key: "uri", label: "Connection string", type: "secret", placeholder: "postgresql://user:password@host:5432/db", pattern: /^postgres(ql)?:\/\//, normalize: normalizeDbUri }],
    server: (v) => ({ command: "npx", args: ["-y", "@modelcontextprotocol/server-postgres", v.uri] }),
  },
  {
    id: "supabase",
    name: "Supabase",
    category: "Data",
    tagline: "Tables, SQL and logs of a Supabase project",
    kind: "mcp",
    steps: [
      { text: "Create a personal access token", url: "https://supabase.com/dashboard/account/tokens", label: "supabase.com/dashboard/account/tokens" },
      { text: "Copy the project's reference id (Project Settings → General)" },
    ],
    fields: [
      { key: "token", label: "Access token", type: "secret", placeholder: "sbp_…", pattern: /^sbp_/ },
      { key: "projectRef", label: "Project ref", type: "text", placeholder: "abcdefghijklmnop", pattern: /^[a-z0-9]{10,40}$/ },
      { key: "readOnly", label: "Read only", type: "toggle", defaultOn: true, help: "SQL runs as a read-only user" },
    ],
    server: (v) => ({
      command: "npx",
      args: ["-y", "@supabase/mcp-server-supabase", `--project-ref=${v.projectRef}`, ...(on(v.readOnly) ? ["--read-only"] : [])],
      env: { SUPABASE_ACCESS_TOKEN: v.token },
    }),
  },
  {
    id: "hubspot",
    name: "HubSpot",
    category: "Sales",
    tagline: "Contacts, companies, deals and notes in your CRM",
    kind: "mcp",
    steps: [
      { text: "In HubSpot, create a private app (Settings → Integrations → Private Apps)", url: "https://app.hubspot.com/private-apps", label: "HubSpot private apps" },
      { text: "Give it the CRM scopes bots need, then copy its access token" },
    ],
    fields: [{ key: "token", label: "Private app token", type: "secret", placeholder: "pat-…", pattern: /^pat-/ }],
    server: (v) => ({ command: "npx", args: ["-y", "@hubspot/mcp-server"], env: { PRIVATE_APP_ACCESS_TOKEN: v.token } }),
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "Payments",
    tagline: "Customers, payments, invoices and subscriptions",
    kind: "mcp",
    steps: [
      { text: "Create a restricted key with only the permissions bots need", url: "https://dashboard.stripe.com/apikeys", label: "dashboard.stripe.com/apikeys" },
    ],
    fields: [{ key: "token", label: "Restricted key", type: "secret", placeholder: "rk_live_…", pattern: /^(rk|sk)_(live|test)_/ }],
    server: (v) => ({ type: "http", url: "https://mcp.stripe.com", headers: { Authorization: `Bearer ${v.token}` } }),
  },
  {
    id: "brave-search",
    name: "Brave Search",
    category: "Search",
    tagline: "Web, news and image search without a browser",
    kind: "mcp",
    steps: [{ text: "Get a free API key", url: "https://api-dashboard.search.brave.com/app/keys", label: "api-dashboard.search.brave.com" }],
    fields: [{ key: "token", label: "API key", type: "secret", placeholder: "BSA…" }],
    server: (v) => ({ command: "npx", args: ["-y", "@brave/brave-search-mcp-server"], env: { BRAVE_API_KEY: v.token } }),
  },
];

/** The Google app behind a native catalog entry (Gmail, Calendar, Drive, Sheets); null for the rest. */
export function googleAppOf(connectorId: string): GoogleApp | null {
  return ({ gmail: "gmail", "google-calendar": "calendar", "google-drive": "drive", "google-sheets": "sheets" } as const)[connectorId as "gmail"] ?? null;
}

/** The apps a bot or chat can use or ask for: everything but Nexus's own settings (calls). */
export const APP_CONNECTORS: ConnectorDef[] = CONNECTORS.filter((c) => c.kind !== "alert");

export function connectorById(id: string): ConnectorDef | undefined {
  return CONNECTORS.find((c) => c.id === id);
}

/**
 * What the user typed → the values to store, or the first problem. An empty
 * secret keeps the one already stored (editing without retyping the token).
 */
export function validateConnectorValues(
  def: ConnectorDef,
  input: Record<string, unknown>,
  stored: Record<string, string> = {},
): { ok: true; values: Record<string, string> } | { ok: false; error: string } {
  const values: Record<string, string> = {};
  for (const f of def.fields) {
    const raw = input[f.key];
    if (f.type === "toggle") {
      values[f.key] = raw === undefined ? (stored[f.key] ?? String(f.defaultOn ?? false)) : String(raw === true || raw === "true");
      continue;
    }
    let v = typeof raw === "string" ? raw.trim() : "";
    if (!v && f.type === "secret" && stored[f.key]) v = stored[f.key]!;
    if (!v) {
      if (f.optional) continue;
      return { ok: false, error: `${f.label} is required` };
    }
    if (v.length > 4000 || /[\r\n]/.test(v)) return { ok: false, error: `${f.label} doesn't look right` };
    if (f.normalize) v = f.normalize(v);
    if (f.type === "select" && f.options && !f.options.some((o) => o.value === v)) {
      return { ok: false, error: `${f.label} must be one of the choices` };
    }
    if (f.pattern && !f.pattern.test(v)) {
      return { ok: false, error: `${f.label} doesn't look right${f.placeholder ? ` — expected something like ${f.placeholder}` : ""}` };
    }
    values[f.key] = v;
  }
  const problem = def.validate?.(values);
  if (problem) return { ok: false, error: problem };
  return { ok: true, values };
}

/** What the browser may see: plain values, and only *whether* each secret is set. */
export function publicValues(def: ConnectorDef, values: Record<string, string>): { values: Record<string, string>; secretsSet: string[] } {
  const out: Record<string, string> = {};
  const secretsSet: string[] = [];
  for (const f of def.fields) {
    if (values[f.key] === undefined) continue;
    if (f.type === "secret") secretsSet.push(f.key);
    else out[f.key] = values[f.key]!;
  }
  return { values: out, secretsSet };
}

/** The MCP servers connected apps give one bot (connector id → server). */
export function connectorServers(rows: { id: string; values: Record<string, string> }[]): BotMcpServers {
  const out: BotMcpServers = {};
  for (const r of rows) {
    const def = connectorById(r.id);
    if (!def?.server) continue;
    // What was saved, checked again as if typed: plain fields (a Slack team
    // id, an API URL) are not "kept" like secrets, so they go in as input.
    const checked = validateConnectorValues(def, r.values, r.values);
    if (checked.ok) out[def.id] = def.server(checked.values);
  }
  return out;
}
