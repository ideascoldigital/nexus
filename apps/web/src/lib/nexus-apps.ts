/**
 * The connected apps of a Nexus chat (spec 35, "Connecting from the chat"):
 * the same catalog a bot gets, decided by the same per-app bot lists.
 *
 * - Gmail, Calendar and Drive go through Nexus (`nexux_gmail_*`,
 *   `nexux_calendar_*`, `nexux_drive_*`): the Google token never leaves it.
 * - MCP apps (MongoDB, Slack, GitHub…) are their own MCP servers, added to the
 *   chat's `--mcp-config`. A bot runs them in its computer; the chat has none,
 *   so a local one (`npx`) runs on this Mac. It starts with a clean
 *   environment — PATH, HOME and its own token, nothing of Nexus's (no Claude
 *   token, no vault key) — and only its tools are allowed, never a shell.
 */

import type { GoogleApp } from "@/lib/gmail";
import type { BotMcpServers } from "@/lib/bot-mcp";
import { APP_CONNECTORS, googleAppOf } from "@/lib/connectors";

/** What a local MCP server keeps of the environment, besides its own variables. */
export const HOST_MCP_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG"] as const;

// Runs the server with only the variables it was given: `node -e` gets
// argv [node, keysJson, command, ...args]. Signals pass through; its exit is ours.
const CLEAN_ENV_LAUNCHER = [
  'const { spawn } = require("node:child_process");',
  "const [keys, cmd, ...args] = process.argv.slice(1);",
  `const env = {};`,
  `for (const k of [...${JSON.stringify(HOST_MCP_ENV)}, ...JSON.parse(keys)]) if (process.env[k] !== undefined) env[k] = process.env[k];`,
  'const child = spawn(cmd, args, { env, stdio: "inherit" });',
  'child.on("error", (e) => { console.error(String(e)); process.exit(1); });',
  'child.on("exit", (code, signal) => (signal ? process.kill(process.pid, signal) : process.exit(code ?? 0)));',
  'for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => child.kill(s));',
].join("\n");

/**
 * One connector's MCP entry as the chat runs it on this Mac. A remote server
 * (http/sse) is used as it is; a local one is wrapped so it inherits nothing
 * from Nexus. Its own variables stay in `env` (not on the command line, where
 * `ps` would show them).
 */
export function hostMcpServer(server: Record<string, unknown>, node: string = process.execPath): Record<string, unknown> {
  if (server.type === "http" || server.type === "sse" || typeof server.command !== "string") return server;
  const env = (server.env ?? {}) as Record<string, string>;
  const args = Array.isArray(server.args) ? (server.args as string[]) : [];
  return {
    type: "stdio",
    command: node,
    // A server that is a node script (WhatsApp) runs on Nexus's own node, not
    // whichever one the PATH finds.
    args: ["-e", CLEAN_ENV_LAUNCHER, JSON.stringify(Object.keys(env)), server.command === "node" ? node : server.command, ...args],
    env,
  };
}

export type ConnectableApp = { id: string; name: string; tagline: string };

export type NexusApps = {
  /** MCP servers to add to the chat's config, by connector id. */
  servers: BotMcpServers;
  /** Names of what is connected: the MCP apps and the Google apps with an account. */
  connected: { id: string; name: string }[];
  google: Record<GoogleApp, string[]>;
  /** Catalog apps it does not have, offered with a connect card. */
  connectable: ConnectableApp[];
};

/** Splits the catalog into what this chat has and what it could ask for. Pure, for tests. */
export function splitCatalog(mcpIds: string[], google: Record<GoogleApp, string[]>) {
  const has = (id: string) => {
    const app = googleAppOf(id);
    return app ? google[app].length > 0 : mcpIds.includes(id);
  };
  return {
    connected: APP_CONNECTORS.filter((c) => has(c.id)).map((c) => ({ id: c.id, name: c.name })),
    connectable: APP_CONNECTORS.filter((c) => !has(c.id)).map((c) => ({ id: c.id, name: c.name, tagline: c.tagline })),
  };
}
