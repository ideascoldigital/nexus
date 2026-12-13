// Files a bot hands the user (spec 31). The bot saves them in its outbox and
// references them in its reply (`![caption](outbox://slide-1.png)`); after the
// run, the manager copies each one out of the container into the data dir and
// rewrites the reference to a Nexus URL, so the chat shows images inline and
// other files as downloads — the container (and its files) may be gone later.

import fs from "node:fs";
import path from "node:path";
import { getConfig } from "@nexux/config";
import { BOT_OUTBOX, botFileSize, copyFromBot } from "@nexux/sandbox";

export const MAX_FILES_PER_REPLY = 20;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** One reference to a file in the outbox: the URL as written, and the file name inside the outbox. */
export type OutboxRef = { url: string; name: string };

const LINK = /\]\(\s*<?([^)\s>]+)>?\s*(?:"[^"]*")?\s*\)/g;

/** The outbox file a markdown link target points at, or null. Only plain names inside the outbox count. */
export function outboxName(url: string): string | null {
  let rel: string | null = null;
  if (url.startsWith("outbox://")) rel = url.slice("outbox://".length);
  else if (url.startsWith("file://" + BOT_OUTBOX + "/")) rel = url.slice(("file://" + BOT_OUTBOX + "/").length);
  else if (url.startsWith(BOT_OUTBOX + "/")) rel = url.slice(BOT_OUTBOX.length + 1);
  if (rel === null) return null;
  try {
    rel = decodeURIComponent(rel);
  } catch {
    return null;
  }
  // One level, no traversal: "slide-1.png", "Informe final.pdf".
  if (!/^[\w.\- ()]+$/.test(rel) || rel.startsWith(".") || rel.length > 120) return null;
  return rel;
}

export function findOutboxRefs(text: string): OutboxRef[] {
  const seen = new Map<string, OutboxRef>();
  for (const m of text.matchAll(LINK)) {
    const name = outboxName(m[1]!);
    if (name && !seen.has(m[1]!)) seen.set(m[1]!, { url: m[1]!, name });
  }
  return [...seen.values()].slice(0, MAX_FILES_PER_REPLY);
}

export function botFilesDir(botId: string, runId?: string): string {
  const base = path.join(getConfig().dataDir, "bot-files", botId);
  return runId ? path.join(base, runId) : base;
}

export function botFileUrl(botId: string, runId: string, name: string): string {
  return `/api/bots/${botId}/files/${runId}/${encodeURIComponent(name)}`;
}

/** Swap each reference for its Nexus URL (or a note when it could not be fetched). */
export function rewriteOutboxRefs(text: string, done: Map<string, string | null>): string {
  return text.replace(LINK, (whole, url: string) => {
    if (!done.has(url)) return whole;
    const to = done.get(url);
    return to ? whole.replace(url, to) : whole.replace(url, "#missing-file");
  });
}

/**
 * Copy the files a reply references out of the bot's computer and point the
 * reply at them. Missing, oversized or non-regular files are left as a
 * "#missing-file" link, so the chat says so instead of showing a broken image.
 */
export async function collectBotFiles(opts: {
  botId: string;
  runId: string;
  container: string;
  /** The daemon the container is on; null = this machine (D-85). */
  dockerHost?: string | null;
  text: string;
}): Promise<string> {
  const refs = findOutboxRefs(opts.text);
  if (refs.length === 0) return opts.text;
  const dir = botFilesDir(opts.botId, opts.runId);
  fs.mkdirSync(dir, { recursive: true });
  const done = new Map<string, string | null>();
  for (const ref of refs) {
    const remote = `${BOT_OUTBOX}/${ref.name}`;
    const target = { host: opts.dockerHost ?? null };
    const size = await botFileSize(opts.container, remote, target);
    if (size === null || size > MAX_FILE_BYTES) {
      done.set(ref.url, null);
      continue;
    }
    // `docker cp` reads from the daemon and writes here, so a file made on
    // another machine still lands in Nexus's own folder.
    const ok = await copyFromBot(opts.container, remote, path.join(dir, ref.name), target);
    done.set(ref.url, ok ? botFileUrl(opts.botId, opts.runId, ref.name) : null);
  }
  return rewriteOutboxRefs(opts.text, done);
}

/** An image in a reply: `![alt](target)` or `![alt](<target with spaces>)`. */
const IMAGE_LINK = /!\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))\s*(?:"[^"]*")?\s*\)/g;

/** Where files on this computer live; not Nexus's own URLs (/api/…). */
const LOCAL_ROOT = /^\/(Users|home|Volumes|private|tmp|var|opt)\//;

/**
 * The file on this computer an image target names — `/Users/me/shot.png`,
 * `/private/tmp/…`, `~/shot.png`, `file:///…` — or null. Only images:
 * anything else stays a link, which the chat opens in the editor.
 */
export function localImagePath(url: string, home: string): string | null {
  let raw = url.trim();
  if (raw.startsWith("file://")) raw = raw.slice("file://".length);
  try {
    raw = decodeURI(raw);
  } catch {
    return null;
  }
  if (raw.startsWith("~/")) raw = path.join(home, raw.slice(2));
  if (!LOCAL_ROOT.test(raw) || raw.includes("\0") || !IMAGE_EXT.test(raw)) return null;
  return path.normalize(raw);
}

/** A name the file route serves: plain characters, no leading dot. */
function servedName(file: string): string {
  const ext = path.extname(file).toLowerCase();
  const stem = path.basename(file, path.extname(file)).replace(/[^\w.\- ()]+/g, "-").replace(/^[.\s-]+/, "").slice(0, 80);
  return `${stem || "image"}${ext}`;
}

/**
 * A bot that works on this computer (the Nexus chat) shows an image by its
 * path here, which the chat — a web page — cannot load. Copy each one into
 * Nexus's folder for the run and point the reply at that copy, so it shows
 * now and later (screenshots often live in a temp folder that goes away).
 * A file that is missing, too big or not a regular file becomes the
 * "#missing-file" note.
 */
export function collectLocalImages(opts: {
  botId: string;
  runId: string;
  text: string;
  home: string;
  /** Where the copies go; the run's folder by default (tests pass their own). */
  dir?: string;
}): string {
  const found = new Map<string, string>();
  for (const m of opts.text.matchAll(IMAGE_LINK)) {
    const url = (m[1] ?? m[2])!;
    const file = localImagePath(url, opts.home);
    if (file && !found.has(url)) found.set(url, file);
    if (found.size >= MAX_FILES_PER_REPLY) break;
  }
  if (found.size === 0) return opts.text;
  const dir = opts.dir ?? botFilesDir(opts.botId, opts.runId);
  const done = new Map<string, string | null>();
  const copied = new Map<string, string>();
  for (const [url, file] of found) {
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || st.size > MAX_FILE_BYTES) {
        done.set(url, null);
        continue;
      }
      let name = copied.get(file);
      if (!name) {
        fs.mkdirSync(dir, { recursive: true });
        const target = freeFilePath(dir, servedName(file));
        fs.copyFileSync(file, target);
        name = path.basename(target);
        copied.set(file, name);
      }
      done.set(url, botFileUrl(opts.botId, opts.runId, name));
    } catch {
      done.set(url, null);
    }
  }
  return opts.text.replace(IMAGE_LINK, (whole, angled: string | undefined, bare: string | undefined) => {
    const url = (angled ?? bare)!;
    if (!done.has(url)) return whole;
    const to = done.get(url) ?? "#missing-file";
    return angled ? whole.replace(`<${url}>`, to) : whole.replace(url, to);
  });
}

/** A bot is deleted: its files go with it. */
export function removeBotFiles(botId: string): void {
  fs.rmSync(botFilesDir(botId), { recursive: true, force: true });
}

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".json": "application/json",
  ".html": "text/plain; charset=utf-8", // shown as text, never run in Nexus's origin
  ".zip": "application/zip",
};

export function contentTypeFor(name: string): string {
  return TYPES[path.extname(name).toLowerCase()] ?? "application/octet-stream";
}

export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;

/** How the chat shows a file a bot handed over, before anything leaves Nexus. */
export type PreviewKind = "markdown" | "text" | "image" | "none";

export function previewKind(name: string): PreviewKind {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".md" || ext === ".markdown") return "markdown";
  if (IMAGE_EXT.test(name)) return "image";
  if ([".txt", ".csv", ".tsv", ".json", ".html", ".xml", ".yaml", ".yml", ".log"].includes(ext)) return "text";
  return "none";
}

/**
 * What "Open" may hand to the system's default app: documents, images and
 * media. A bot names its files, so anything that could run when opened (a
 * .command, .sh, .app, .exe…) is only ever saved and shown in its folder.
 */
const OPENABLE = new Set([
  ".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic",
  ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".log",
  ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".odt", ".ods", ".odp", ".rtf", ".pages", ".numbers", ".key",
  ".mp3", ".wav", ".m4a", ".mp4", ".mov", ".webm",
  ".zip",
]);

export function openableBotFile(name: string): boolean {
  return OPENABLE.has(path.extname(name).toLowerCase());
}

/** A free path for `name` in `dir`: "AUDIT.md", then "AUDIT (1).md", "AUDIT (2).md"… */
export function freeFilePath(dir: string, name: string, exists: (p: string) => boolean = fs.existsSync): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let i = 1; exists(candidate); i++) candidate = path.join(dir, `${stem} (${i})${ext}`);
  return candidate;
}

/** The OS command that opens a saved file, or shows it selected in its folder. */
export function fileOpenerCommand(platform: NodeJS.Platform, file: string, reveal: boolean): string[] {
  if (platform === "darwin") return reveal ? ["open", "-R", file] : ["open", file];
  if (platform === "win32") return reveal ? ["explorer.exe", `/select,${file}`] : ["explorer.exe", file];
  return ["xdg-open", reveal ? path.dirname(file) : file];
}
