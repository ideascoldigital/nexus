import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

import { hostMcpServer, splitCatalog } from "./nexus-apps";

test("a local app's MCP server runs on this Mac with only PATH, HOME and its own variables", () => {
  const entry = hostMcpServer({
    command: process.execPath,
    args: ["-e", "process.stdout.write(JSON.stringify(process.env))"],
    env: { MDB_MCP_CONNECTION_STRING: "mongodb://u:p@h/db" },
  });
  assert.equal(entry.type, "stdio");
  // Its secret is in env, never on the command line.
  assert.ok(!(entry.args as string[]).some((a) => a.includes("mongodb://")));

  // What Claude Code does: its own environment plus the entry's env.
  const out = spawnSync(entry.command as string, entry.args as string[], {
    env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: "sk-claude", NEXUX_VAULT_KEY: "vault", ...(entry.env as Record<string, string>) },
    encoding: "utf8",
  });
  assert.equal(out.status, 0, out.stderr);
  const seen = JSON.parse(out.stdout) as Record<string, string>;
  assert.equal(seen.MDB_MCP_CONNECTION_STRING, "mongodb://u:p@h/db");
  assert.equal(seen.PATH, process.env.PATH);
  assert.equal(seen.CLAUDE_CODE_OAUTH_TOKEN, undefined, "Nexus's Claude token stays out");
  assert.equal(seen.NEXUX_VAULT_KEY, undefined);
});

test("the launcher passes the server's exit code through", () => {
  const entry = hostMcpServer({ command: process.execPath, args: ["-e", "process.exit(3)"] });
  assert.equal(spawnSync(entry.command as string, entry.args as string[]).status, 3);
});

test("a remote app's MCP server is used as it is", () => {
  const github = { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer x" } };
  assert.deepEqual(hostMcpServer(github), github);
});

test("the catalog splits into what the chat has and what it can ask for", () => {
  const { connected, connectable } = splitCatalog(["mongodb"], { gmail: [], calendar: ["me@x.com"], drive: [], sheets: [] });
  assert.deepEqual(connected.map((c) => c.id).sort(), ["google-calendar", "mongodb"]);
  const ids = connectable.map((c) => c.id);
  assert.ok(ids.includes("gmail") && ids.includes("google-drive") && ids.includes("slack"));
  assert.ok(!ids.includes("mongodb") && !ids.includes("google-calendar"));
});
