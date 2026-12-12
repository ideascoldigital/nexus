import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";

import { botFilesDir, contentTypeFor, fileOpenerCommand, freeFilePath, openableBotFile } from "@/lib/bot-files";
import { localRequestRejection } from "@/lib/local-request";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ botId: string; runId: string; name: string }> };

const SEGMENT = /^[\w-]+$/;

/**
 * A file a bot handed the user, copied out of its computer when the reply
 * came in. Served sandboxed: an SVG or HTML from a bot never runs script in
 * Nexus's origin, even when opened directly.
 */
/** The stored file a request names, or null. */
async function storedFile(params: Params["params"]): Promise<{ file: string; full: string } | null> {
  const { botId, runId, name } = await params;
  const file = decodeURIComponent(name);
  if (!SEGMENT.test(botId) || !SEGMENT.test(runId) || file.includes("/") || file.includes("\\") || file.startsWith(".")) return null;
  const dir = botFilesDir(botId, runId);
  const full = path.resolve(dir, file);
  if (!full.startsWith(dir + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return { file, full };
}

export async function GET(_req: NextRequest, { params }: Params) {
  const found = await storedFile(params);
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { file, full } = found;
  return new NextResponse(fs.readFileSync(full), {
    headers: {
      "Content-Type": contentTypeFor(file),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file)}`,
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

/**
 * The desktop app's webview does nothing with a download link, so the chat
 * asks Nexus — running on this computer as the user — to put the file in
 * Downloads and then open it with the system's app ("open") or show it in its
 * folder ("save"). Only files the chat can't run: see openableBotFile.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const refused = localRequestRejection(req);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  const found = await storedFile(params);
  if (!found) return NextResponse.json({ error: "This file is no longer available" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { action?: unknown };
  const action = body.action === "open" ? "open" : body.action === "save" ? "save" : null;
  if (!action) return NextResponse.json({ error: "action must be open or save" }, { status: 400 });
  if (action === "open" && !openableBotFile(found.file)) {
    return NextResponse.json({ error: "This kind of file is only saved, not opened from the chat" }, { status: 400 });
  }
  const downloads = path.join(os.homedir(), "Downloads");
  await fs.promises.mkdir(downloads, { recursive: true });
  const saved = freeFilePath(downloads, found.file);
  await fs.promises.copyFile(found.full, saved, fs.constants.COPYFILE_EXCL);
  const [cmd, ...args] = fileOpenerCommand(process.platform, saved, action === "save");
  const child = spawn(cmd!, args, { detached: true, stdio: "ignore" });
  child.on("error", (err) => console.warn(`[bot-files] ${cmd} failed: ${err.message}`));
  child.unref();
  return NextResponse.json({ saved, action });
}
