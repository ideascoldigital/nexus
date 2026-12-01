import assert from "node:assert/strict";
import fs from "node:fs";
import { after, beforeEach, test } from "node:test";

// Env setup must stay above every other import (throwaway DB → ephemeral vault key).
import { testDbDir } from "./routes.test-setup";
import { NextRequest } from "next/server";
import { prisma } from "@nexux/db";

import { PUT as putApp } from "./google/app/route";
import { POST as startOAuth } from "./google/oauth/start/route";
import { GET as callback } from "./google/oauth/callback/route";
import { GET as listAccounts } from "./google/accounts/route";
import { POST as botSheets } from "./bots/[botId]/sheets/route";
import { GET as connectorList } from "./connectors/route";
import { grantVault, revokeVault } from "@/lib/bot-vault-access";
import { createMcpContext } from "@/lib/mcp-context";

const SHEETS = "https://www.googleapis.com/auth/spreadsheets";
const ID = "1AbCdEfGhIjKlMnOp";

// A fake Google: the token endpoint, and Sheets answering like the real API.
type Call = { url: string; method: string; auth: string | null; body: string };
const calls: Call[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  calls.push({ url, method, auth: new Headers(init?.headers).get("authorization"), body: typeof init?.body === "string" ? init.body : "" });
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  if (url.startsWith("https://oauth2.googleapis.com/token")) {
    return json(200, { access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, scope: `openid email ${SHEETS}` });
  }
  if (url.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) return json(200, { email: "me@example.com" });
  const u = new URL(url);
  if (u.pathname === `/v4/spreadsheets/${ID}`) {
    return json(200, {
      spreadsheetId: ID,
      properties: { title: "Ideascol - Registro de gastos 2026" },
      sheets: [{ properties: { sheetId: 0, title: "Gastos 2026", gridProperties: { rowCount: 1000, columnCount: 6 } } }],
    });
  }
  if (u.pathname.startsWith(`/v4/spreadsheets/${ID}/values/`) && u.pathname.endsWith(":append")) {
    const n = (JSON.parse(String(init?.body)) as { values: unknown[] }).values.length;
    return json(200, { updates: { updatedRange: "'Gastos 2026'!A36:F37", updatedRows: n, updatedCells: n * 6 } });
  }
  if (u.pathname.startsWith(`/v4/spreadsheets/${ID}/values/`) && method === "PUT") {
    return json(200, { updatedRange: "'Gastos 2026'!F7", updatedRows: 1, updatedCells: 1 });
  }
  if (u.pathname.startsWith(`/v4/spreadsheets/${ID}/values/`)) {
    return json(200, { range: "'Gastos 2026'!A1:F3", values: [["Fecha", "Proveedor", "Monto"], ["2026-11-03", "Explee", "12"]] });
  }
  if (u.pathname.startsWith("/v4/spreadsheets/")) return json(404, { error: { message: "Requested entity was not found." } });
  return realFetch(input, init);
}) as typeof fetch;

after(async () => {
  globalThis.fetch = realFetch;
  await prisma.$disconnect();
  fs.rmSync(testDbDir, { recursive: true, force: true });
});

beforeEach(async () => {
  calls.length = 0;
  await prisma.connectedAccount.deleteMany({ where: { providerType: "google" } });
  await prisma.oAuthState.deleteMany({});
  await prisma.bot.deleteMany({});
});

const req = (url: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost:3100${url}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", host: "localhost:3100", ...headers },
  });

async function consentSheets() {
  await putApp(req("/api/google/app", "PUT", { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "shh" }));
  const { url } = await (await startOAuth(req("/api/google/oauth/start", "POST", { apps: ["sheets"] }))).json();
  assert.match(new URL(url).searchParams.get("scope")!, /auth\/spreadsheets/);
  const state = new URL(url).searchParams.get("state")!;
  await callback(req(`/api/google/oauth/callback?state=${state}&code=c0de`, "GET"));
}

test("Sheets connects with its own consent and shows as connected", async () => {
  await consentSheets();
  const [account] = await (await listAccounts()).json();
  assert.deepEqual(account.apps, ["sheets"]);
  const connectors = await (await connectorList()).json();
  assert.equal(connectors.find((c: { id: string }) => c.id === "google-sheets").connected, true);
});

test("bots read a spreadsheet and add rows to it — the user's own, not a copy", async () => {
  await consentSheets();
  const isa = await prisma.bot.create({ data: { name: "Isa" } });
  const call = (body: unknown, token?: string) =>
    botSheets(req(`/api/bots/${isa.id}/sheets`, "POST", body, token ? { "x-nexux-vault-token": token } : {}), { params: Promise.resolve({ botId: isa.id }) });

  assert.equal((await call({ tool: "accounts" })).status, 401, "no run, no Sheets");
  const token = grantVault({ botId: isa.id, runId: "r1", container: "c", dockerHost: null });

  const info = await (await call({ tool: "info", spreadsheet: `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0` }, token)).json();
  assert.deepEqual(info.tabs.map((t: { title: string }) => t.title), ["Gastos 2026"]);

  const read = await (await call({ tool: "read", spreadsheet: ID, tab: "Gastos 2026" }, token)).json();
  assert.deepEqual(read.values[0], ["Fecha", "Proveedor", "Monto"]);
  assert.ok(calls.some((c) => c.url.includes(encodeURIComponent("'Gastos 2026'"))), "the tab name is quoted for A1");

  const rows = [["2026-11-30", "ElevenLabs", "6.00"], ["2026-11-20", "Cloudflare", "0"]];
  const added = await (await call({ tool: "append", spreadsheet: ID, tab: "Gastos 2026", rows }, token)).json();
  assert.equal(added.rows, 2);
  const append = calls.find((c) => c.url.includes(":append"))!;
  assert.equal(new URL(append.url).searchParams.get("valueInputOption"), "USER_ENTERED");
  assert.equal(new URL(append.url).searchParams.get("insertDataOption"), "INSERT_ROWS");
  assert.equal(append.auth, "Bearer at-1");
  assert.deepEqual(JSON.parse(append.body).values, rows);

  assert.equal((await call({ tool: "append", spreadsheet: ID, rows: [] }, token)).status, 400, "rows are required");
  assert.equal((await call({ tool: "info", spreadsheet: "not a sheet" }, token)).status, 400);
  assert.equal((await call({ tool: "info", spreadsheet: "missing0000000" }, token)).status, 404);
  revokeVault(token);
});

test("the Nexus chat edits spreadsheets as its own bot; API tokens without a chat get none", async () => {
  await consentSheets();
  const chat = await prisma.bot.create({ data: { name: "Nexus", kind: "nexus" } });
  const ctx = createMcpContext({ botId: chat.id });
  assert.deepEqual(await ctx.sheets({ tool: "accounts" }), ["me@example.com"]);
  const up = (await ctx.sheets({ tool: "update", spreadsheet: ID, tab: "Gastos 2026", range: "F7", rows: [["6.00"]] })) as { range: string };
  assert.equal(up.range, "'Gastos 2026'!F7");
  await assert.rejects(ctx.sheets({ tool: "update", spreadsheet: ID, rows: [["x"]] }), /sheets: range/);
  await assert.rejects(ctx.sheets({ tool: "delete", spreadsheet: ID }), /sheets: tool/, "no tool deletes anything");
  await assert.rejects(createMcpContext().sheets({ tool: "accounts" }), /only available in the Nexus chat/);
});
