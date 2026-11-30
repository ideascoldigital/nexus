/**
 * Google Drive's tools (spec 41), one implementation for both callers: a bot's
 * computer (relayed through /api/bots/:id/drive) and the Nexus chat (its
 * nexux_drive_* tools). Picks the account the caller may use, runs the call,
 * and logs every file it creates with who made it.
 */

import { prisma } from "@nexux/db";

import { addressOf } from "@/lib/gmail";
import { DriveInputError, type DriveKind } from "@/lib/google-drive";
import { GoogleApiError, googleAccountsFor, type GoogleAccount } from "@/services/google";
import { createFile, createFolder, downloadFile, readFile, searchFiles } from "@/services/google-drive";

export type DriveCall =
  | { tool: "accounts" }
  | { tool: "search"; account?: string; query?: string; kind?: DriveKind; folderId?: string; max?: number }
  | { tool: "read"; account?: string; fileId: string; offset?: number }
  | { tool: "download"; account?: string; fileId: string }
  | { tool: "create_folder"; account?: string; name: string; parentId?: string }
  | {
      tool: "create_file";
      account?: string;
      name: string;
      /** Text the caller wrote, or base64 bytes of a file it uploads. */
      content?: string;
      base64?: string;
      mimeType?: string;
      folderId?: string;
      convertTo?: "document" | "spreadsheet" | "presentation";
      description?: string;
    };

/** An answer for the caller: a result, or an error it should read and adapt to. */
export type DriveOutcome = { ok: true; result: unknown } | { ok: false; error: string; status: number };

/** The account a call is for: the one named, or the only one this caller may use. */
function pick(accounts: GoogleAccount[], wanted: string | undefined): GoogleAccount | string {
  if (!accounts.length) {
    return "No Google Drive is connected for you. Ask the user to connect it (Connect Apps → Google Drive).";
  }
  if (wanted?.trim()) {
    const a = accounts.find((x) => x.email === addressOf(wanted));
    return a ?? `You can't use ${wanted}. Your Drive accounts: ${accounts.map((x) => x.email).join(", ")}.`;
  }
  if (accounts.length === 1) return accounts[0]!;
  return `Say which account (account: …). Yours: ${accounts.map((x) => x.email).join(", ")}.`;
}

export async function runDriveTool(botId: string, call: DriveCall): Promise<DriveOutcome> {
  const accounts = await googleAccountsFor(botId, "drive");
  if (call.tool === "accounts") return { ok: true, result: accounts.map((a) => a.email) };
  const picked = pick(accounts, call.account);
  if (typeof picked === "string") return { ok: false, error: picked, status: 403 };
  const accountId = picked.id;
  try {
    switch (call.tool) {
      case "search":
        return { ok: true, result: await searchFiles(accountId, call) };
      case "read":
        return { ok: true, result: await readFile(accountId, call) };
      case "download":
        return { ok: true, result: await downloadFile(accountId, call.fileId) };
      case "create_folder": {
        const f = await createFolder(accountId, call);
        await logCreated(botId, `folder "${f.name}"`, picked.email);
        return { ok: true, result: f };
      }
      case "create_file": {
        if ((call.content === undefined) === (call.base64 === undefined)) {
          return { ok: false, error: "drive: give either content (text) or base64 (a file's bytes)", status: 400 };
        }
        const data = call.base64 !== undefined ? Buffer.from(call.base64, "base64") : Buffer.from(call.content!, "utf8");
        const mimeType =
          call.mimeType?.trim() ||
          (call.base64 !== undefined ? "application/octet-stream" : /\.md$/i.test(call.name) ? "text/markdown" : /\.csv$/i.test(call.name) ? "text/csv" : "text/plain");
        const f = await createFile(accountId, { ...call, mimeType, data });
        await logCreated(botId, `file "${f.name}"`, picked.email);
        return { ok: true, result: f };
      }
    }
  } catch (err) {
    if (err instanceof DriveInputError) return { ok: false, error: `drive: ${err.message}`, status: 400 };
    if (err instanceof GoogleApiError) return { ok: false, error: err.message, status: err.status };
    throw err;
  }
}

/** New files in someone's Drive leave a line in the log, like a sent email does. */
async function logCreated(botId: string, what: string, email: string) {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { name: true } });
  console.log(`[drive] ${bot?.name ?? botId} created ${what} in ${email}'s Drive`);
}
