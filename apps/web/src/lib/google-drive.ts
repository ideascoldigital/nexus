// Google Drive for bots and the Nexus chat (spec 41), the pure half: search
// queries, how each kind of file is read as text, and what a file looks like
// to a bot. No I/O — services/google-drive.ts calls the API.

export const DRIVE_API = "https://www.googleapis.com/drive/v3";
export const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

export const FOLDER_MIME = "application/vnd.google-apps.folder";
const DOC_MIME = "application/vnd.google-apps.document";
const SHEET_MIME = "application/vnd.google-apps.spreadsheet";
const SLIDES_MIME = "application/vnd.google-apps.presentation";

/** The kinds a search can be narrowed to, in words a bot would use. */
export const DRIVE_KINDS = {
  folder: [FOLDER_MIME],
  document: [DOC_MIME, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/msword"],
  spreadsheet: [SHEET_MIME, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv"],
  presentation: [SLIDES_MIME, "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  pdf: ["application/pdf"],
  image: ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"],
} as const;
export type DriveKind = keyof typeof DRIVE_KINDS;
export const DRIVE_KIND_NAMES = Object.keys(DRIVE_KINDS) as DriveKind[];

/** Anything bigger is too much to hand a bot in one go. */
export const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
/** Text a read returns per call; `next` continues. */
export const READ_CHUNK = 40_000;

export class DriveInputError extends Error {}

/** A Drive query string is quoted with single quotes; escape those and backslashes. */
export function quote(v: string): string {
  return `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/** A file id from Drive, or a Drive/Docs URL the user pasted. */
export function fileIdOf(input: string): string {
  const v = input.trim();
  const m = v.match(/\/d\/([A-Za-z0-9_-]{10,})/) ?? v.match(/[?&]id=([A-Za-z0-9_-]{10,})/) ?? v.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  const id = m ? m[1]! : v;
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) throw new DriveInputError(`"${input}" is not a Drive file id or link`);
  return id;
}

/** The `q` for files.list: free text, a kind, a folder. Never trashed files. */
export function buildQuery(opts: { text?: string; kind?: DriveKind; folderId?: string; nameOnly?: boolean }): string {
  const parts = ["trashed = false"];
  const text = opts.text?.trim();
  if (text) parts.push(opts.nameOnly ? `name contains ${quote(text)}` : `(name contains ${quote(text)} or fullText contains ${quote(text)})`);
  if (opts.kind) {
    const mimes = DRIVE_KINDS[opts.kind];
    parts.push(`(${mimes.map((m) => `mimeType = ${quote(m)}`).join(" or ")})`);
  }
  if (opts.folderId) parts.push(`${quote(fileIdOf(opts.folderId))} in parents`);
  return parts.join(" and ");
}

/**
 * How to get a file's text: Google's own formats are exported (Docs as plain
 * text, Sheets as CSV — the first sheet —, Slides as text), plain-text files are
 * downloaded as they are, and anything else has no text to read here.
 */
export function readPlan(mimeType: string): { export: string } | { media: true } | null {
  if (mimeType === DOC_MIME) return { export: "text/plain" };
  if (mimeType === SHEET_MIME) return { export: "text/csv" };
  if (mimeType === SLIDES_MIME) return { export: "text/plain" };
  if (mimeType.startsWith("application/vnd.google-apps.")) return null; // forms, drawings, folders…
  if (mimeType.startsWith("text/") || /^application\/(json|xml|javascript|x-yaml|yaml|x-sh|sql)$/.test(mimeType)) return { media: true };
  return null;
}

/**
 * Google's formats have no bytes of their own: a download exports them to the
 * matching Office/PDF format. Others download as they are.
 */
export function downloadPlan(mimeType: string): { export: string; ext: string } | { media: true } | null {
  if (mimeType === DOC_MIME) return { export: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: ".docx" };
  if (mimeType === SHEET_MIME) return { export: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: ".xlsx" };
  if (mimeType === SLIDES_MIME) return { export: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ext: ".pptx" };
  if (mimeType === "application/vnd.google-apps.drawing") return { export: "image/png", ext: ".png" };
  if (mimeType.startsWith("application/vnd.google-apps.")) return null;
  return { media: true };
}

/** One slice of a long text, and where the next one starts (null at the end). */
export function sliceText(text: string, offset = 0, size = READ_CHUNK): { text: string; next: number | null; total: number } {
  const start = Math.max(0, Math.floor(offset) || 0);
  const end = Math.min(text.length, start + size);
  return { text: text.slice(start, end), next: end < text.length ? end : null, total: text.length };
}

export type ApiFile = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
  parents?: string[];
  owners?: { emailAddress?: string; displayName?: string }[];
  description?: string;
};

export const FILE_FIELDS = "id,name,mimeType,modifiedTime,size,webViewLink,parents,owners(emailAddress,displayName),description";

const KIND_OF = new Map<string, string>(
  (Object.entries(DRIVE_KINDS) as [DriveKind, readonly string[]][]).flatMap(([k, ms]) => ms.map((m) => [m, k] as const)),
);

/** A file as a bot sees it: what it is, when it changed, where to open it. */
export function summarizeFile(f: ApiFile) {
  return {
    id: f.id,
    name: f.name,
    kind: KIND_OF.get(f.mimeType) ?? f.mimeType,
    modified: f.modifiedTime,
    size: f.size ? Number(f.size) : undefined,
    owner: f.owners?.[0]?.emailAddress,
    link: f.webViewLink,
    readable: readPlan(f.mimeType) !== null || undefined,
  };
}

/** A name safe to save under on a computer: no folders, no control characters. */
export function safeFileName(name: string, ext = ""): string {
  const base = name.replace(/[/\\\u0000-\u001f]+/g, "-").replace(/^\.+/, "").trim().slice(0, 180) || "file";
  return ext && !base.toLowerCase().endsWith(ext) ? base + ext : base;
}
