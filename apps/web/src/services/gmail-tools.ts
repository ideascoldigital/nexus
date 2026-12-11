/**
 * Gmail's tools (spec 34), one implementation for both callers: a bot's
 * computer (relayed through /api/bots/:id/gmail) and the Nexus chat (its
 * nexux_gmail_* tools). Validates the call, picks the account the caller may
 * use, and logs every email sent with who sent it.
 */

import { prisma } from "@nexux/db";
import { z } from "zod";

import { validAddresses } from "@/lib/bot-mail";
import { addressOf, MAX_ATTACHMENT_TOTAL_BYTES, MAX_ATTACHMENTS, type MailAttachment } from "@/lib/gmail";
import {
  createDraft,
  downloadAttachment,
  GmailError,
  googleAccountsFor,
  readMessage,
  readThread,
  searchMail,
  sendMail,
  type GoogleAccount,
} from "@/services/google";

const mail = {
  account: z.string().optional(),
  to: z.string().min(3).max(2000),
  cc: z.string().max(2000).optional(),
  bcc: z.string().max(2000).optional(),
  subject: z.string().max(500).default(""),
  body: z.string().max(50_000).default(""),
  threadId: z.string().max(200).optional(),
  /**
   * Files to send with it, as bytes: the caller reads them from its own disk
   * (the bot's computer, the user's Mac for the chat) and Nexus never opens a
   * path it is handed.
   */
  attachments: z
    .array(
      z.object({
        name: z.string().min(1).max(255),
        mimeType: z.string().max(200).optional(),
        base64: z.string().min(1).regex(/^[A-Za-z0-9+/=\r\n]+$/, "must be base64"),
      }),
    )
    .max(MAX_ATTACHMENTS)
    .optional(),
};

const withFiles = (files: MailAttachment[]) => (files.length ? `, with ${files.map((f) => f.filename).join(", ")} attached` : "");

/** The files of a call as bytes, or why they can't go. */
export function mailAttachments(list: { name: string; mimeType?: string; base64: string }[] | undefined): MailAttachment[] | string {
  const files = (list ?? []).map((a) => ({ filename: a.name, mimeType: a.mimeType, data: Buffer.from(a.base64, "base64") }));
  const empty = files.find((f) => !f.data.length);
  if (empty) return `gmail: "${empty.filename}" is empty`;
  const total = files.reduce((n, f) => n + f.data.length, 0);
  if (total > MAX_ATTACHMENT_TOTAL_BYTES) {
    const mb = (n: number) => Math.round((n / 1048576) * 10) / 10;
    return `gmail: the attachments add up to ${mb(total)} MB; an email can carry about ${mb(MAX_ATTACHMENT_TOTAL_BYTES)} MB. Send fewer or smaller files, or share them from Drive.`;
  }
  return files;
}

export const gmailCallSchema = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("accounts") }),
  z.object({ tool: z.literal("search"), account: z.string().optional(), query: z.string().max(500).default(""), max: z.number().int().min(1).max(25).optional() }),
  z.object({ tool: z.literal("read"), account: z.string().optional(), threadId: z.string().max(200).optional(), messageId: z.string().max(200).optional() }),
  z.object({ tool: z.literal("attachment"), account: z.string().optional(), messageId: z.string().min(1).max(200), filename: z.string().max(500).optional() }),
  z.object({ tool: z.literal("draft"), ...mail }),
  z.object({ tool: z.literal("send"), ...mail }),
]);

export type GmailCall = z.infer<typeof gmailCallSchema>;

/** An answer for the caller: a result, or an error it should read and adapt to. */
export type ToolOutcome = { ok: true; result: unknown } | { ok: false; error: string; status: number };

/** Parses a raw call; the error reads like the tool's own. */
export function parseCall<T>(schema: z.ZodType<T>, raw: unknown, prefix: string): { ok: true; call: T } | { ok: false; error: string; status: 400 } {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, call: parsed.data };
  const why = parsed.error.issues.map((i) => `${i.path.join(".") || "input"} ${i.message}`).join("; ");
  return { ok: false, error: `${prefix}: ${why}`, status: 400 };
}

/** The account a call is for: the one named, or the only one this caller may use. */
function pick(accounts: GoogleAccount[], wanted: string | undefined): GoogleAccount | string {
  if (!accounts.length) return "No Gmail account is connected for you. Ask the user to connect it (Connect Apps → Gmail).";
  if (wanted?.trim()) {
    const a = accounts.find((x) => x.email === addressOf(wanted));
    return a ?? `You can't use ${wanted}. Your accounts: ${accounts.map((x) => x.email).join(", ")}.`;
  }
  if (accounts.length === 1) return accounts[0]!;
  return `Say which account (account: …). Yours: ${accounts.map((x) => x.email).join(", ")}.`;
}

export async function runGmailTool(botId: string, call: GmailCall): Promise<ToolOutcome> {
  const accounts = await googleAccountsFor(botId);
  if (call.tool === "accounts") return { ok: true, result: accounts.map((a) => a.email) };
  const account = pick(accounts, call.account);
  if (typeof account === "string") return { ok: false, error: account, status: 403 };

  try {
    if (call.tool === "search") return { ok: true, result: await searchMail(account.id, call.query, call.max) };
    if (call.tool === "read") {
      if (call.threadId) return { ok: true, result: await readThread(account.id, call.threadId) };
      if (call.messageId) return { ok: true, result: await readMessage(account.id, call.messageId) };
      return { ok: false, error: "gmail_read needs a threadId or a messageId", status: 400 };
    }
    // The bytes (base64): the caller saves them where it can read them.
    if (call.tool === "attachment") return { ok: true, result: await downloadAttachment(account.id, call.messageId, call.filename) };
    if (!validAddresses(call.to, { required: true }) || !validAddresses(call.cc) || !validAddresses(call.bcc)) {
      return { ok: false, error: "gmail: to, cc and bcc must be email addresses, comma-separated", status: 400 };
    }
    if (!call.subject.trim() && !call.body.trim() && !call.attachments?.length) {
      return { ok: false, error: "gmail: the email needs a subject, a body or an attachment", status: 400 };
    }
    const attachments = mailAttachments(call.attachments);
    if (typeof attachments === "string") return { ok: false, error: attachments, status: 400 };
    const out = {
      from: account.email,
      to: call.to,
      cc: call.cc,
      bcc: call.bcc,
      subject: call.subject,
      body: call.body,
      threadId: call.threadId,
      ...(attachments.length ? { attachments } : {}),
    };
    if (call.tool === "draft") {
      const d = await createDraft(account.id, out);
      return { ok: true, result: { ...d, message: `Saved as a draft in ${account.email}${withFiles(attachments)}.` } };
    }
    const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { name: true } });
    const s = await sendMail(account.id, out);
    const files = attachments.length ? ` with ${attachments.length} attachment${attachments.length === 1 ? "" : "s"}` : "";
    console.log(`[gmail] ${bot?.name ?? botId} sent an email from ${account.email}${files}`);
    return { ok: true, result: { ...s, message: `Sent from ${account.email}${withFiles(attachments)}.` } };
  } catch (err) {
    if (err instanceof GmailError) return { ok: false, error: err.message, status: err.status };
    throw err;
  }
}
