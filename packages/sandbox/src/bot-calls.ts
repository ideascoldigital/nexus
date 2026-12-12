/**
 * Phone calls from inside a bot's computer (D-123): a dependency-free MCP
 * stdio server with one tool, written in with each prompt like Gmail's. It
 * holds no ElevenLabs key — only the running prompt's token — and asks Nexus
 * to call the user with the bot's own voice agent.
 */

import { BOT_HOME, BOT_USER, dockerRun } from "./bot";
import { type DockerTarget } from "./docker-endpoint";

export const BOT_CALLS_MCP_SCRIPT = `${BOT_HOME}/.nexux-calls-mcp.js`;

/** What the tool says, shared with the Nexus chat's (packages/mcp tools/calls.ts). */
export const CALL_ME_DESCRIPTION =
  "Phone the user now: a voice agent with your name calls their phone and says your message. Use it when the user asked to be called (\"call me when the deploy is done\", \"llámame si falla\"), or when something truly cannot wait for them to read the chat. Not for routine updates — those go in your reply. Write the message as you would say it to them, in their language, one to three sentences. At most one call a minute.";

/** The MCP server entry for the bot's config. The token rides in env (0600 file). */
export function botCallsMcpServer(opts: { nexusUrl: string; botId: string; token: string }) {
  return {
    command: "node",
    args: [BOT_CALLS_MCP_SCRIPT],
    env: { NEXUS_URL: opts.nexusUrl, NEXUX_BOT_ID: opts.botId, NEXUX_VAULT_TOKEN: opts.token },
  };
}

export function renderCallsMcpScript(): string {
  return `// Nexus phone-call MCP server. Holds no ElevenLabs key.
const url = (process.env.NEXUS_URL || "").replace(/\\/$/, "") + "/api/bots/" + process.env.NEXUX_BOT_ID + "/call";
const headers = { "content-type": "application/json", "x-nexux-vault-token": process.env.NEXUX_VAULT_TOKEN || "" };
const tools = [
  {
    name: "call_me",
    description: ${JSON.stringify(CALL_ME_DESCRIPTION)},
    inputSchema: { type: "object", properties: { message: { type: "string", description: "What to tell the user on the phone" } }, required: ["message"], additionalProperties: false },
  },
];
async function call(name, args) {
  if (name !== "call_me") return { isError: true, content: [{ type: "text", text: "Unknown tool: " + name }] };
  try {
    const res = await fetch(url, { method: "POST", headers, body: JSON.stringify({ message: (args && args.message) || "" }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) return { isError: true, content: [{ type: "text", text: out.error || ("call: HTTP " + res.status) }] };
    return { content: [{ type: "text", text: "Calling the user now." }] };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: "call: " + (e && e.message || e) }] };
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
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: (msg.params && msg.params.protocolVersion) || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "nexus-calls", version: "1.0.0" } } });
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

export async function writeBotCallsScript(name: string, target?: DockerTarget | null): Promise<void> {
  const res = await dockerRun(target, ["exec", "-i", "-u", BOT_USER, name, "sh", "-c", `umask 077 && cat > ${BOT_CALLS_MCP_SCRIPT}`], {
    stdin: renderCallsMcpScript(),
    timeoutMs: 15_000,
  });
  if (res.code !== 0) throw new Error(`could not write the calls script: ${res.stderr.slice(-200)}`);
}
