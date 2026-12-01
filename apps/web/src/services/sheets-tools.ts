/**
 * Google Sheets' tools (spec 42), one implementation for both callers: a bot's
 * computer (relayed through /api/bots/:id/sheets) and the Nexus chat (its
 * nexux_sheets_* tools). Validates the call, picks the account the caller may
 * use, and logs every write with who made it.
 */

import { prisma } from "@nexux/db";
import { z } from "zod";

import { addressOf } from "@/lib/gmail";
import { SheetsInputError } from "@/lib/google-sheets";
import { GoogleApiError, googleAccountsFor, type GoogleAccount } from "@/services/google";
import { appendRows, readValues, sheetInfo, updateValues } from "@/services/google-sheets";
import type { ToolOutcome } from "@/services/gmail-tools";

const account = z.string().max(320).optional();
const spreadsheet = z.string().min(1).max(2048);
const tab = z.string().max(200).optional();
const cell = z.union([z.string().max(50_000), z.number(), z.boolean(), z.null()]);
const rows = z.array(z.array(cell).max(500)).min(1).max(5000);

export const sheetsCallSchema = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("accounts") }),
  z.object({ tool: z.literal("info"), account, spreadsheet }),
  z.object({ tool: z.literal("read"), account, spreadsheet, tab, range: z.string().max(200).optional(), offset: z.number().int().min(0).optional() }),
  z.object({ tool: z.literal("append"), account, spreadsheet, tab, range: z.string().max(200).optional(), rows }),
  z.object({ tool: z.literal("update"), account, spreadsheet, tab, range: z.string().min(1).max(200), rows }),
]);

export type SheetsCall = z.infer<typeof sheetsCallSchema>;

/** The account a call is for: the one named, or the only one this caller may use. */
function pick(accounts: GoogleAccount[], wanted: string | undefined): GoogleAccount | string {
  if (!accounts.length) {
    return "No Google Sheets is connected for you. Ask the user to connect it (Connect Apps → Google Sheets).";
  }
  if (wanted?.trim()) {
    const a = accounts.find((x) => x.email === addressOf(wanted));
    return a ?? `You can't use ${wanted}. Your Sheets accounts: ${accounts.map((x) => x.email).join(", ")}.`;
  }
  if (accounts.length === 1) return accounts[0]!;
  return `Say which account (account: …). Yours: ${accounts.map((x) => x.email).join(", ")}.`;
}

export async function runSheetsTool(botId: string, call: SheetsCall): Promise<ToolOutcome> {
  const accounts = await googleAccountsFor(botId, "sheets");
  if (call.tool === "accounts") return { ok: true, result: accounts.map((a) => a.email) };
  const picked = pick(accounts, call.account);
  if (typeof picked === "string") return { ok: false, error: picked, status: 403 };
  try {
    switch (call.tool) {
      case "info":
        return { ok: true, result: await sheetInfo(picked.id, call.spreadsheet) };
      case "read":
        return { ok: true, result: await readValues(picked.id, call) };
      case "append": {
        const r = await appendRows(picked.id, call);
        await logWrite(botId, `added ${r.rows} row(s) at ${r.range}`, picked.email);
        return { ok: true, result: r };
      }
      case "update": {
        const r = await updateValues(picked.id, call);
        await logWrite(botId, `updated ${r.range}`, picked.email);
        return { ok: true, result: r };
      }
    }
  } catch (err) {
    if (err instanceof SheetsInputError) return { ok: false, error: `sheets: ${err.message}`, status: 400 };
    if (err instanceof GoogleApiError) return { ok: false, error: err.message, status: err.status };
    throw err;
  }
}

/** Changes to someone's spreadsheet leave a line in the log, like a sent email does. */
async function logWrite(botId: string, what: string, email: string) {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { name: true } });
  console.log(`[sheets] ${bot?.name ?? botId} ${what} in ${email}'s spreadsheet`);
}
