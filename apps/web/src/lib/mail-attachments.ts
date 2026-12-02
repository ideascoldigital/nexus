// An email attachment for the Nexus chat: Gmail hands over its bytes, and the
// chat — a `claude` with Read — needs a file to open (a PDF invoice, an image,
// a spreadsheet). Saved under the system's temp folder, one folder per
// download so two files with the same name never collide.

import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
