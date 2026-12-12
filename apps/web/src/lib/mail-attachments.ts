// An email attachment for the Nexus chat: Gmail hands over its bytes, and the
// chat — a `claude` with Read — needs a file to open (a PDF invoice, an image,
// a spreadsheet). Saved under the system's temp folder, one folder per
// download so two files with the same name never collide.

import { randomBytes } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";

import { MAX_ATTACHMENT_TOTAL_BYTES, MAX_ATTACHMENTS, mimeTypeFor } from "@/lib/gmail";
import { safeFileName } from "@/lib/google-drive";

export const MAIL_ATTACHMENTS_DIR = join(tmpdir(), "nexus-mail-attachments");

export async function saveMailAttachment(
  f: { name: string; mimeType: string; base64: string; size: number },
  root = MAIL_ATTACHMENTS_DIR,
): Promise<{ saved: string; name: string; size: number; mimeType: string }> {
  const dir = join(root, randomBytes(6).toString("hex"));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const saved = join(dir, safeFileName(f.name));
  await writeFile(saved, Buffer.from(f.base64, "base64"), { mode: 0o600 });
  return { saved, name: f.name, size: f.size, mimeType: f.mimeType };
}

/**
 * Files the Nexus chat attaches to an email, by path on this computer — the
 * chat is a `claude` on the user's Mac that can already read them with its own
 * tools. Absolute paths (or ~/…), regular files only, read into the bytes the
 * Gmail tools take. A string says which path can't go and why.
 */
export async function readMailAttachments(
  paths: unknown,
  home = homedir(),
): Promise<{ name: string; mimeType: string; base64: string }[] | string> {
  if (paths === undefined || paths === null) return [];
  const list = Array.isArray(paths) ? paths : [paths];
  if (list.length > MAX_ATTACHMENTS) return `gmail: at most ${MAX_ATTACHMENTS} attachments per email`;
  const out: { name: string; mimeType: string; base64: string }[] = [];
  let total = 0;
  for (const raw of list) {
    if (typeof raw !== "string" || !raw.trim()) return "gmail: attachments are file paths";
    const p = raw.trim().replace(/^~(?=$|\/)/, home);
    if (!isAbsolute(p)) return `gmail: "${raw}" is not an absolute path; give the full path of the file`;
    const info = await stat(p).catch(() => null);
    if (!info) return `gmail: there is no file at ${raw}`;
    if (!info.isFile()) return `gmail: ${raw} is not a file`;
    total += info.size;
    if (total > MAX_ATTACHMENT_TOTAL_BYTES) {
      return `gmail: the attachments are over the ${Math.round(MAX_ATTACHMENT_TOTAL_BYTES / 1048576)} MB an email can carry. Send fewer or smaller files, or share them from Drive.`;
    }
    const name = basename(p);
    out.push({ name, mimeType: mimeTypeFor(name), base64: (await readFile(p)).toString("base64") });
  }
  return out;
}
