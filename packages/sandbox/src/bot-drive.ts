/**
 * Google Drive inside a bot's computer (spec 41): a dependency-free MCP stdio
 * server, written in with each prompt like Gmail's and Calendar's. It holds no
 * Google token — only the running prompt's token — and relays every call to
 * Nexus. Unlike them it also touches the computer's disk: a download is saved
 * as a file, and an upload reads one.
 */

import { BOT_DOWNLOADS, BOT_HOME, BOT_USER, dockerRun } from "./bot";
import { type DockerTarget } from "./docker-endpoint";

export const BOT_DRIVE_MCP_SCRIPT = `${BOT_HOME}/.nexux-drive-mcp.js`;

/** The MCP server entry for the bot's config. The token rides in env (0600 file). */
export function botDriveMcpServer(opts: { nexusUrl: string; botId: string; token: string }) {
  return {
    command: "node",
    args: [BOT_DRIVE_MCP_SCRIPT],
    env: { NEXUS_URL: opts.nexusUrl, NEXUX_BOT_ID: opts.botId, NEXUX_VAULT_TOKEN: opts.token },
  };
}

export function renderDriveMcpScript(): string {
  return `// Nexus Google Drive MCP server (spec 41). Holds no Google token.
const fs = require("fs");
const path = require("path");
const base = (process.env.NEXUS_URL || "").replace(/\\/$/, "") + "/api/bots/" + process.env.NEXUX_BOT_ID + "/drive";
const headers = { "content-type": "application/json", "x-nexux-vault-token": process.env.NEXUX_VAULT_TOKEN || "" };
const DOWNLOADS = ${JSON.stringify(BOT_DOWNLOADS)};
const MAX = 25 * 1024 * 1024;
const account = { type: "string", description: "Which connected Google account to use. Leave it out when you have only one." };
const fileId = { type: "string", description: "A file id from drive_search, or a Drive / Docs link" };
const folderId = { type: "string", description: "A folder id from drive_search (kind: folder) or a folder link. Leave it out for My Drive" };
const convertTo = { type: "string", enum: ["document", "spreadsheet", "presentation"], description: "Turn it into a Google Doc / Sheet / Slides (Markdown or text → document, CSV → spreadsheet, .pptx → presentation)" };
const tools = [
  {
    name: "drive_accounts",
    description: "The Google accounts whose Drive you can use.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "drive_search",
    description: "Find files and folders in Google Drive by name and content, newest first when there is no text. Returns ids, kinds, owners and links.",
    inputSchema: { type: "object", properties: { account, query: { type: "string", description: "Words in the name or the content" }, kind: { type: "string", enum: ["folder", "document", "spreadsheet", "presentation", "pdf", "image"] }, folderId: { type: "string", description: "Only what is directly inside this folder" }, max: { type: "number", description: "1–100, default 25" } }, additionalProperties: false },
  },
  {
    name: "drive_read",
    description: "Read a file as text: Google Docs and Slides as text, Sheets as CSV (first sheet), and plain-text files (txt, md, csv, json…). Long files come in parts: call again with offset = next until next is null. For PDFs, images and Office files use drive_download.",
    inputSchema: { type: "object", properties: { account, fileId, offset: { type: "number" } }, required: ["fileId"], additionalProperties: false },
  },
  {
    name: "drive_download",
    description: "Save a file onto this computer (Google Docs/Sheets/Slides as .docx/.xlsx/.pptx), up to 25 MB. Returns where it was saved.",
    inputSchema: { type: "object", properties: { account, fileId, path: { type: "string", description: "Where to save it: a folder or a full file path. Default " + DOWNLOADS } }, required: ["fileId"], additionalProperties: false },
  },
  {
    name: "drive_upload",
    description: "Upload a file from this computer to Google Drive as a new file, up to 25 MB.",
    inputSchema: { type: "object", properties: { account, path: { type: "string", description: "The file on this computer" }, name: { type: "string", description: "Its name in Drive. Default: the file's name" }, folderId, convertTo, description: { type: "string" } }, required: ["path"], additionalProperties: false },
  },
  {
    name: "drive_create_file",
    description: "Create a new file in Google Drive from text you write. With convertTo: document, Markdown becomes a formatted Google Doc; with convertTo: spreadsheet, CSV (name it .csv) becomes a Google Sheet.",
    inputSchema: { type: "object", properties: { account, name: { type: "string", description: "e.g. Report.md, data.csv" }, content: { type: "string" }, folderId, convertTo, description: { type: "string" } }, required: ["name", "content"], additionalProperties: false },
  },
  {
    name: "drive_create_folder",
    description: "Create a new folder in Google Drive.",
    inputSchema: { type: "object", properties: { account, name: { type: "string" }, parentId: folderId }, required: ["name"], additionalProperties: false },
  },
];
async function relay(body) {
  const res = await fetch(base, { method: "POST", headers, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || ("drive: HTTP " + res.status));
  return out;
}
const MIME = { ".md": "text/markdown", ".txt": "text/plain", ".csv": "text/csv", ".json": "application/json", ".html": "text/html", ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".zip": "application/zip" };
async function run(name, args) {
  args = args || {};
  const tool = name.replace(/^drive_/, "");
  if (tool === "download") {
    const f = await relay({ tool: "download", account: args.account, fileId: args.fileId });
    let target = args.path ? path.resolve(args.path) : DOWNLOADS;
    if (!args.path || (fs.existsSync(target) && fs.statSync(target).isDirectory()) || /[\\/]$/.test(args.path)) target = path.join(target, f.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(f.base64, "base64"));
    return { saved: target, size: f.size, mimeType: f.mimeType };
  }
  if (tool === "upload") {
    const file = path.resolve(String(args.path || ""));
    const st = fs.statSync(file);
    if (!st.isFile()) throw new Error(file + " is not a file");
    if (st.size > MAX) throw new Error(file + " is over 25 MB");
    return relay({ tool: "create_file", account: args.account, name: args.name || path.basename(file), base64: fs.readFileSync(file).toString("base64"), mimeType: MIME[path.extname(file).toLowerCase()], folderId: args.folderId, convertTo: args.convertTo, description: args.description });
  }
  if (tool === "accounts") return relay({ tool });
  return relay({ ...args, tool });
}
async function call(name, args) {
  try {
    const out = await run(name, args);
    return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: String(e && e.message || e) }] };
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
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: (msg.params && msg.params.protocolVersion) || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "nexus-drive", version: "1.0.0" } } });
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

export async function writeBotDriveScript(name: string, target?: DockerTarget | null): Promise<void> {
  const res = await dockerRun(target, ["exec", "-i", "-u", BOT_USER, name, "sh", "-c", `umask 077 && cat > ${BOT_DRIVE_MCP_SCRIPT}`], {
    stdin: renderDriveMcpScript(),
    timeoutMs: 15_000,
  });
  if (res.code !== 0) throw new Error(`could not write the Drive script: ${res.stderr.slice(-200)}`);
}
