/**
 * Google Sheets inside a bot's computer (spec 42): a dependency-free MCP stdio
 * server, written in with each prompt like Gmail's, Calendar's and Drive's. It
 * holds no Google token — only the running prompt's token — and relays every
 * call to Nexus, which talks to Sheets with the account's own token.
 */

import { BOT_HOME, BOT_USER, dockerRun } from "./bot";
import { type DockerTarget } from "./docker-endpoint";

export const BOT_SHEETS_MCP_SCRIPT = `${BOT_HOME}/.nexux-sheets-mcp.js`;

/** The MCP server entry for the bot's config. The token rides in env (0600 file). */
export function botSheetsMcpServer(opts: { nexusUrl: string; botId: string; token: string }) {
  return {
    command: "node",
    args: [BOT_SHEETS_MCP_SCRIPT],
    env: { NEXUS_URL: opts.nexusUrl, NEXUX_BOT_ID: opts.botId, NEXUX_VAULT_TOKEN: opts.token },
  };
}

/** The tools, shared with the Nexus chat's descriptions in spirit (packages/mcp tools/google.ts). */
export const SHEETS_TOOL_NAMES = ["sheets_accounts", "sheets_info", "sheets_read", "sheets_append", "sheets_update"] as const;

export function renderSheetsMcpScript(): string {
  return `// Nexus Google Sheets MCP server (spec 42). Holds no Google token.
const base = (process.env.NEXUS_URL || "").replace(/\\/$/, "") + "/api/bots/" + process.env.NEXUX_BOT_ID + "/sheets";
const headers = { "content-type": "application/json", "x-nexux-vault-token": process.env.NEXUX_VAULT_TOKEN || "" };
const account = { type: "string", description: "Which connected Google account to use. Leave it out when you have only one." };
const spreadsheet = { type: "string", description: "The spreadsheet's id or link (a docs.google.com/spreadsheets link, or an id from drive_search)" };
const tab = { type: "string", description: "The tab's name, e.g. Gastos 2026. Leave it out for the first tab" };
const rows = { type: "array", items: { type: "array", items: {} }, description: "Rows, each a list of cells in column order. Write values as you would type them: 2026-11-30, 6.00, =SUM(B2:B9)" };
const tools = [
  {
    name: "sheets_accounts",
    description: "The Google accounts whose spreadsheets you can use.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "sheets_info",
    description: "A spreadsheet's title, link and tabs (with their sizes). Start here to learn the tab names.",
    inputSchema: { type: "object", properties: { account, spreadsheet }, required: ["spreadsheet"], additionalProperties: false },
  },
  {
    name: "sheets_read",
    description: "Read values as the sheet shows them: a whole tab, or a range (A1:F50). Long tabs come in parts — call again with offset = next until next is null. firstRow is the sheet row of the first value.",
    inputSchema: { type: "object", properties: { account, spreadsheet, tab, range: { type: "string", description: "e.g. A1:F50, or A:F for whole columns" }, offset: { type: "number" } }, required: ["spreadsheet"], additionalProperties: false },
  },
  {
    name: "sheets_append",
    description: "Add rows after the last row of the table in a tab, matching its columns. Never overwrites existing rows. Read the header row first so each cell lands in the right column.",
    inputSchema: { type: "object", properties: { account, spreadsheet, tab, range: { type: "string", description: "Optional: the table's columns, e.g. A:F" }, rows }, required: ["spreadsheet", "rows"], additionalProperties: false },
  },
  {
    name: "sheets_update",
    description: "Write values into a range, replacing what those cells had (e.g. fix a total, fill a column). Only when the user asked for that change.",
    inputSchema: { type: "object", properties: { account, spreadsheet, tab, range: { type: "string", description: "The top-left cell or the range, e.g. B7 or B7:D7" }, rows }, required: ["spreadsheet", "range", "rows"], additionalProperties: false },
  },
];
async function call(name, args) {
  try {
    const res = await fetch(base, { method: "POST", headers, body: JSON.stringify({ ...(args || {}), tool: name.replace(/^sheets_/, "") }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) return { isError: true, content: [{ type: "text", text: out.error || ("sheets: HTTP " + res.status) }] };
    return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: "sheets: " + (e && e.message || e) }] };
  }
}
let buf = "";
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
process.stdin.setEncoding("utf8");
process.stdin.on("data", async (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id === undefined) continue; // notifications
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: (msg.params && msg.params.protocolVersion) || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "nexus-sheets", version: "1.0.0" } } });
    } else if (msg.method === "tools/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { tools } });
    } else if (msg.method === "tools/call") {
      send({ jsonrpc: "2.0", id: msg.id, result: await call(msg.params.name, msg.params.arguments) });
    } else if (msg.method === "ping") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
    }
  }
});
`;
}

export async function writeBotSheetsScript(name: string, target?: DockerTarget | null): Promise<void> {
  const res = await dockerRun(target, ["exec", "-i", "-u", BOT_USER, name, "sh", "-c", `umask 077 && cat > ${BOT_SHEETS_MCP_SCRIPT}`], {
    stdin: renderSheetsMcpScript(),
    timeoutMs: 15_000,
  });
  if (res.code !== 0) throw new Error(`could not write the Sheets script: ${res.stderr.slice(-200)}`);
}
