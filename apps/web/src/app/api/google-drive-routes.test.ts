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
import { PATCH as patchAccount } from "./google/accounts/[accountId]/route";
import { POST as botDrive } from "./bots/[botId]/drive/route";
import { GET as connectorList } from "./connectors/route";
import { grantVault, revokeVault } from "@/lib/bot-vault-access";
import { createMcpContext } from "@/lib/mcp-context";

const GMAIL = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose";
const DRIVE = "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file";

// A fake Google: whatever scopes the test grants, and Drive answering like the real API.
type Call = { url: string; method: string; auth: string | null; body: Buffer };
const calls: Call[] = [];
let granted = `openid email ${GMAIL}`;
const realFetch = globalThis.fetch;
const DOC = { id: "doc1AbCdEfGhIj", name: "PRD", mimeType: "application/vnd.google-apps.document", webViewLink: "https://docs.google.com/document/d/doc1AbCdEfGhIj/edit" };
const PDF = { id: "pdf1AbCdEfGhIj", name: "scan.pdf", mimeType: "application/pdf", size: "4" };
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  const raw = init?.body;
  const body = typeof raw === "string" ? Buffer.from(raw) : raw instanceof Uint8Array ? Buffer.from(raw) : Buffer.alloc(0);
  calls.push({ url, method, auth: new Headers(init?.headers).get("authorization"), body });
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  if (url.startsWith("https://oauth2.googleapis.com/token")) {
    return json(200, { access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, scope: granted });
  }
  if (url.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) return json(200, { email: "me@example.com" });
  const u = new URL(url);
  if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages")) return json(200, { messages: [], resultSizeEstimate: 0 });
  if (u.pathname === "/calendar/v3/users/me/calendarList") {
    return json(200, { items: [{ id: "me@example.com", summary: "Me", accessRole: "owner", primary: true }] });
  }
  if (u.pathname === "/drive/v3/files" && method === "GET") return json(200, { files: [DOC, PDF] });
  if (u.pathname === `/drive/v3/files/${DOC.id}/export`) return new Response("Line one\nLine two");
  if (u.pathname === `/drive/v3/files/${DOC.id}`) return json(200, DOC);
  if (u.pathname === `/drive/v3/files/${PDF.id}` && u.searchParams.get("alt") === "media") return new Response(new Uint8Array([37, 80, 68, 70]));
  if (u.pathname === `/drive/v3/files/${PDF.id}`) return json(200, PDF);
  if (u.pathname === "/drive/v3/files/missing0000") return json(404, { error: { message: "File not found: missing0000." } });
  if (u.pathname === "/drive/v3/files" && method === "POST") {
    const meta = JSON.parse(body.toString());
    return json(200, { id: "folder1", ...meta, webViewLink: "https://drive.google.com/drive/folders/folder1" });
  }
  if (u.pathname === "/upload/drive/v3/files" && method === "POST") {
    const meta = JSON.parse(body.toString().split("\r\n\r\n")[1]!.split("\r\n")[0]!);
    return json(200, { id: "new1", name: meta.name, mimeType: meta.mimeType ?? "text/markdown", webViewLink: "https://drive.google.com/file/d/new1" });
  }
  return realFetch(input, init);
}) as typeof fetch;

after(async () => {
  globalThis.fetch = realFetch;
  await prisma.$disconnect();
  fs.rmSync(testDbDir, { recursive: true, force: true });
});

beforeEach(async () => {
  calls.length = 0;
  granted = `openid email ${GMAIL}`;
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
const p = <T>(v: T) => ({ params: Promise.resolve(v) });

async function consent(apps: string[]) {
  await putApp(req("/api/google/app", "PUT", { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "shh" }));
  const { url } = await (await startOAuth(req("/api/google/oauth/start", "POST", { apps }))).json();
  const state = new URL(url).searchParams.get("state")!;
  return { url: new URL(url), res: await callback(req(`/api/google/oauth/callback?state=${state}&code=c0de`, "GET")) };
}

test("Drive is added to a Gmail account with one more consent, and shows as connected", async () => {
  await consent(["gmail"]);
  granted = `openid email ${GMAIL} ${DRIVE}`;
  const { url, res } = await consent(["drive"]);
  assert.match(url.searchParams.get("scope")!, /drive\.readonly/);
  assert.match(url.searchParams.get("scope")!, /drive\.file/);
  assert.equal(res.status, 200);
  const [account] = await (await listAccounts()).json();
  assert.deepEqual(account.apps, ["gmail", "drive"]);
  const connectors = await (await connectorList()).json();
  assert.equal(connectors.find((c: { id: string }) => c.id === "google-drive").connected, true);
});

test("bots: search, read, download and create — only with a live run token and an allowed account", async () => {
  granted = `openid email ${DRIVE}`;
  await consent(["drive"]);
  const [account] = await (await listAccounts()).json();
  const isa = await prisma.bot.create({ data: { name: "Isa" } });
  const other = await prisma.bot.create({ data: { name: "Other" } });
  await patchAccount(req("", "PATCH", { botIds: [isa.id] }), p({ accountId: account.id }));
  const call = (botId: string, body: unknown, token?: string) =>
    botDrive(req(`/api/bots/${botId}/drive`, "POST", body, token ? { "x-nexux-vault-token": token } : {}), p({ botId }));

  assert.equal((await call(isa.id, { tool: "accounts" })).status, 401, "no run, no Drive");
  const token = grantVault({ botId: isa.id, runId: "r1", container: "c", dockerHost: null });
  const otherToken = grantVault({ botId: other.id, runId: "r2", container: "c2", dockerHost: null });
  assert.deepEqual(await (await call(isa.id, { tool: "accounts" }, token)).json(), ["me@example.com"]);
  assert.equal((await call(other.id, { tool: "search" }, otherToken)).status, 403, "an account not shared with it");

  const found = await (await call(isa.id, { tool: "search", query: "PRD", kind: "document" }, token)).json();
  assert.equal(found[0].kind, "document");
  const q = new URL(calls.find((c) => c.url.includes("/drive/v3/files?"))!.url).searchParams.get("q")!;
  assert.match(q, /fullText contains 'PRD'/);
  assert.ok(calls.filter((c) => c.url.includes("/drive/v3/")).every((c) => c.auth === "Bearer at-1"));

  // A link works as an id; a Google Doc is read as text, in slices.
  const read = await (await call(isa.id, { tool: "read", fileId: DOC.webViewLink }, token)).json();
  assert.equal(read.text, "Line one\nLine two");
  assert.equal(read.next, null);
  assert.equal((await call(isa.id, { tool: "read", fileId: PDF.id }, token)).status, 400, "a PDF has no text here");
  assert.equal((await call(isa.id, { tool: "read", fileId: "missing0000" }, token)).status, 404);

  const dl = await (await call(isa.id, { tool: "download", fileId: PDF.id }, token)).json();
  assert.equal(Buffer.from(dl.base64, "base64").toString(), "%PDF");
  assert.equal(dl.name, "scan.pdf");

  const folder = await (await call(isa.id, { tool: "create_folder", name: "Reports" }, token)).json();
  assert.equal(folder.kind, "folder");

  // Markdown into a Google Doc: one multipart upload, metadata then the text.
  const doc = await (await call(isa.id, { tool: "create_file", name: "Summary.md", content: "# Hi", convertTo: "document", folderId: "folder1AbCdEf" }, token)).json();
  assert.equal(doc.id, "new1");
  const upload = calls.find((c) => c.url.includes("/upload/drive/v3/files"))!;
  assert.equal(new URL(upload.url).searchParams.get("uploadType"), "multipart");
  const sent = upload.body.toString();
  assert.match(sent, /"mimeType":"application\/vnd\.google-apps\.document"/);
  assert.match(sent, /"parents":\["folder1AbCdEf"\]/);
  assert.match(sent, /content-type: text\/markdown\r\n\r\n# Hi/);
  assert.equal((await call(isa.id, { tool: "create_file", name: "x.txt" }, token)).status, 400, "content or bytes");

  revokeVault(token);
  revokeVault(otherToken);
  assert.equal((await call(isa.id, { tool: "accounts" }, token)).status, 401, "the token dies with the run");
});

test("the Nexus chat uses Drive as its own bot; API tokens without a chat get none", async () => {
  granted = `openid email ${DRIVE}`;
  await consent(["drive"]);
  const [account] = await (await listAccounts()).json();
  const chat = await prisma.bot.create({ data: { name: "Nexus", kind: "nexus" } });
  const ctx = createMcpContext({ botId: chat.id });
  assert.deepEqual(await ctx.drive({ tool: "accounts" }), ["me@example.com"]);
  const created = (await ctx.drive({ tool: "create_file", name: "Notes.md", content: "hello" })) as { id: string };
  assert.equal(created.id, "new1");
  await assert.rejects(ctx.drive({ tool: "download", fileId: PDF.id }), /Unknown Drive tool/, "no disk to save to");

  await patchAccount(req("", "PATCH", { botIds: ["someone-else"] }), p({ accountId: account.id }));
  await assert.rejects(ctx.drive({ tool: "search" }), /No Google Drive is connected for you/);
  await assert.rejects(createMcpContext().drive({ tool: "accounts" }), /only available in the Nexus chat/);
});

test("the Nexus chat reads Gmail and Calendar as its own bot, with the bots' validation", async () => {
  const CALENDAR = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly";
  granted = `openid email ${GMAIL} ${CALENDAR}`;
  await consent(["gmail", "calendar"]);
  const chat = await prisma.bot.create({ data: { name: "Nexus", kind: "nexus" } });
  const ctx = createMcpContext({ botId: chat.id });

  assert.deepEqual(await ctx.gmail({ tool: "accounts" }), ["me@example.com"]);
  await ctx.gmail({ tool: "search", query: "from:ana@x.com" });
  assert.ok(calls.some((c) => c.url.includes("gmail/v1/users/me/messages") && c.auth === "Bearer at-1"));
  await assert.rejects(ctx.gmail({ tool: "send", to: "not an address", subject: "x" }), /must be email addresses/);
  await assert.rejects(ctx.gmail({ tool: "delete" }), /gmail: tool/, "only the tools the bots have");

  const cals = (await ctx.calendar({ tool: "calendars" })) as Array<{ id: string }>;
  assert.equal(cals[0]!.id, "me@example.com");
  await assert.rejects(ctx.calendar({ tool: "events", timeMin: "tomorrow", timeMax: "later" }), /with an offset/);
  assert.deepEqual(await ctx.drive({ tool: "accounts" }), [], "Drive was not consented");
  await assert.rejects(createMcpContext().gmail({ tool: "accounts" }), /only available in the Nexus chat/);
});
