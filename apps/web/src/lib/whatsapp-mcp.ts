// WhatsApp through Simplifybot (simplifybot.co): a dependency-free MCP stdio
// server for the connectors catalog (spec 35). It runs where the caller runs —
// the Nexus chat on this Mac, or a bot's computer — as `node -e <script>`,
// with the organization's API key in its environment, and talks to
// Simplifybot's public API. Pure: this file only renders the script.
//
// What the public API allows today: approved templates out (WhatsApp accepts
// only templates outside the 24-hour window, and Simplifybot's public API
// sends nothing else), contacts and their messages in. There is no free-text
// send and no push of incoming messages — so whatsapp_send takes plain text
// and picks the approved template that carries it (lib/whatsapp-templates).

import { pickWhatsappTemplate } from "@/lib/whatsapp-templates";

export const SIMPLIFYBOT_API_URL = "https://api.simplifybot.co/api/v1";

export const WHATSAPP_TOOL_NAMES = [
  "whatsapp_status",
  "whatsapp_templates",
  "whatsapp_contacts",
  "whatsapp_contact",
  "whatsapp_messages",
  "whatsapp_unanswered",
  "whatsapp_send",
  "whatsapp_send_template",
] as const;

export function renderWhatsappMcpScript(): string {
  return `// Nexus WhatsApp MCP server (Simplifybot public API).
// Bundlers may wrap inner functions in __name(); the embedded picker needs it.
var __name = (f) => f;
const pickWhatsappTemplate = ${pickWhatsappTemplate.toString()};
const BASE = (process.env.SIMPLIFYBOT_API_URL || ${JSON.stringify(SIMPLIFYBOT_API_URL)}).replace(/\\/$/, "");
const KEY = process.env.SIMPLIFYBOT_API_KEY || "";
const page = { page: { type: "number", description: "1, 2… (default 1)" }, limit: { type: "number", description: "1–100, default 20" } };
const tools = [
  { name: "whatsapp_status", description: "Whether the WhatsApp line(s) of the Simplifybot account are connected.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "whatsapp_templates", description: "The account's WhatsApp message templates (name, language, text with its {{1}} parameters). Only APPROVED ones can be sent.", inputSchema: { type: "object", properties: { status: { type: "string", description: "APPROVED (default), PENDING, REJECTED… or ALL" } }, additionalProperties: false } },
  { name: "whatsapp_contacts", description: "Find WhatsApp contacts by name, email or phone.", inputSchema: { type: "object", properties: { search: { type: "string" }, ...page }, additionalProperties: false } },
  { name: "whatsapp_contact", description: "One contact in full.", inputSchema: { type: "object", properties: { contactId: { type: "string" } }, required: ["contactId"], additionalProperties: false } },
  { name: "whatsapp_messages", description: "A contact's WhatsApp conversation, newest first unless order is asc.", inputSchema: { type: "object", properties: { contactId: { type: "string" }, order: { type: "string", enum: ["desc", "asc"] }, ...page }, required: ["contactId"], additionalProperties: false } },
  { name: "whatsapp_unanswered", description: "Conversations waiting on an answer from the business.", inputSchema: { type: "object", properties: { ...page }, additionalProperties: false } },
  {
    name: "whatsapp_send",
    description: "Send a WhatsApp message to one person, right now — it cannot be undone. Only when the user asked for this message to be sent. Write the message as plain text; WhatsApp only takes Meta-approved templates, so this picks the approved template that can carry it and fills it in, and says which one went. Give exactly one of phone (E.164, e.g. +573001234567), contactId or conversationId.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        contactId: { type: "string" },
        conversationId: { type: "string" },
        name: { type: "string", description: "The contact's name, when the phone is new" },
        message: { type: "string", description: "Plain text, one paragraph" },
        language: { type: "string", description: "Language code of the message, e.g. es (default) or en" },
        template: { type: "string", description: "Use this template when it fits, instead of choosing" },
      },
      required: ["message"],
      additionalProperties: false,
    },
  },
  {
    name: "whatsapp_send_template",
    description: "Send an APPROVED WhatsApp template to one person, right now — it cannot be undone. Only when the user asked for this message to be sent. Give exactly one of phone (E.164, e.g. +573001234567), contactId or conversationId. parameters fill the template's {{1}}, {{2}}… in order. A file goes as the template's header, from a public https link.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        contactId: { type: "string" },
        conversationId: { type: "string" },
        name: { type: "string", description: "The contact's name, when the phone is new" },
        template: { type: "string", description: "The template's name" },
        language: { type: "string", description: "Its language code, e.g. es or es_CO (when it has several)" },
        parameters: { type: "array", items: { type: "string" } },
        headerText: { type: "string" },
        headerType: { type: "string", enum: ["image", "video", "document"] },
        headerLink: { type: "string", description: "Public https URL of the header's image, video or document" },
        headerFilename: { type: "string" },
        whatsappPhoneNumberId: { type: "string", description: "Which line, when the account has several" },
        pauseAgent: { type: "boolean", description: "Pause Simplifybot's own agent in that conversation" },
      },
      required: ["template"],
      additionalProperties: false,
    },
  },
];
function qs(o) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? "?" + s : "";
}
const id = (v) => encodeURIComponent(String(v || ""));
async function api(method, path, body) {
  if (!KEY) throw new Error("No Simplifybot API key: connect WhatsApp in Nexus → Connect Apps.");
  const res = await fetch(BASE + path, {
    method,
    headers: { "x-api-key": KEY, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 500) }; }
  if (!res.ok) {
    const why = [data.code, Array.isArray(data.message) ? data.message.join("; ") : data.message].filter(Boolean).join(": ");
    const retry = res.headers.get("retry-after");
    throw new Error("simplifybot: HTTP " + res.status + (why ? " " + why : "") + (retry ? " (retry after " + retry + "s)" : ""));
  }
  return data;
}
async function run(name, a) {
  a = a || {};
  switch (name) {
    case "whatsapp_status": return api("GET", "/public/whatsapp/status");
    case "whatsapp_templates": {
      const status = String(a.status || "APPROVED").toUpperCase();
      return api("GET", "/public/whatsapp-templates" + qs({ status: status === "ALL" ? undefined : status }));
    }
    case "whatsapp_contacts": return api("GET", "/public/contacts" + qs({ search: a.search, page: a.page, limit: a.limit || 20 }));
    case "whatsapp_contact": return api("GET", "/public/contacts/" + id(a.contactId));
    case "whatsapp_messages": return api("GET", "/public/contacts/" + id(a.contactId) + "/messages" + qs({ order: a.order, page: a.page, limit: a.limit || 20 }));
    case "whatsapp_unanswered": return api("GET", "/public/unanswered-conversations" + qs({ page: a.page, limit: a.limit || 20 }));
    case "whatsapp_send": {
      const to = ["phone", "contactId", "conversationId"].filter((k) => a[k]);
      if (to.length !== 1) throw new Error("Give exactly one of phone, contactId or conversationId.");
      if (!String(a.message || "").trim()) throw new Error("message is empty.");
      const list = await api("GET", "/public/whatsapp-templates?status=APPROVED");
      const pick = pickWhatsappTemplate(list.data || [], { parts: [String(a.message)], language: a.language || "es", prefer: a.template });
      if (!pick.ok) throw new Error(pick.error);
      const body = { [to[0]]: to[0] === "phone" ? String(a.phone).replace(/[\\s()-]/g, "") : a[to[0]], template: { name: pick.name, ...(pick.language ? { language: pick.language } : {}), parameters: pick.parameters } };
      if (a.name) body.name = a.name;
      const sent = await api("POST", "/public/messages/template", body);
      return { ...sent, template: pick.name, sentText: pick.preview };
    }
    case "whatsapp_send_template": {
      const to = ["phone", "contactId", "conversationId"].filter((k) => a[k]);
      if (to.length !== 1) throw new Error("Give exactly one of phone, contactId or conversationId.");
      const template = { name: a.template };
      if (a.language) template.language = a.language;
      if (Array.isArray(a.parameters)) template.parameters = a.parameters.map(String);
      if (a.headerText) template.headerText = a.headerText;
      if (a.headerLink) template.header = { type: a.headerType || "document", link: a.headerLink, ...(a.headerFilename ? { filename: a.headerFilename } : {}) };
      const body = { [to[0]]: to[0] === "phone" ? String(a.phone).replace(/[\\s()-]/g, "") : a[to[0]], template };
      if (a.name) body.name = a.name;
      if (a.whatsappPhoneNumberId) body.whatsappPhoneNumberId = a.whatsappPhoneNumberId;
      if (a.pauseAgent !== undefined) body.pauseAgent = Boolean(a.pauseAgent);
      return api("POST", "/public/messages/template", body);
    }
    default: throw new Error("Unknown tool: " + name);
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
    if (msg.id === undefined) continue;
    try {
      if (msg.method === "initialize") {
        send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: (msg.params && msg.params.protocolVersion) || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "nexus-whatsapp", version: "1.0.0" } } });
      } else if (msg.method === "tools/list") {
        send({ jsonrpc: "2.0", id: msg.id, result: { tools } });
      } else if (msg.method === "tools/call") {
        const out = await run(msg.params.name, msg.params.arguments);
        send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] } });
      } else if (msg.method === "ping") {
        send({ jsonrpc: "2.0", id: msg.id, result: {} });
      } else {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
      }
    } catch (e) {
      send({ jsonrpc: "2.0", id: msg.id, result: { isError: true, content: [{ type: "text", text: String((e && e.message) || e) }] } });
    }
  }
});
`;
}
