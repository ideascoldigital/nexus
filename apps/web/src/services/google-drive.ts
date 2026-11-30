/**
 * The Google Drive connector (spec 41), the I/O half. Uses the account's
 * sealed token through services/google.ts — bots never hold it; they relay
 * through /api/bots/:id/drive with their prompt's token, and the Nexus chat
 * calls it through its nexux_drive_* tools.
 *
 * Scopes are drive.readonly + drive.file: every file can be read, and new
 * files and folders can be created (in My Drive or in folders Nexus made).
 * Nothing the user already has is edited, moved or deleted.
 */

import {
  buildQuery,
  DRIVE_API,
  DRIVE_UPLOAD_API,
  DriveInputError,
  downloadPlan,
  FILE_FIELDS,
  fileIdOf,
  FOLDER_MIME,
  MAX_DOWNLOAD_BYTES,
  readPlan,
  safeFileName,
  sliceText,
  summarizeFile,
  type ApiFile,
  type DriveKind,
} from "@/lib/google-drive";
import { accessToken, GoogleApiError } from "@/services/google";

async function drive(
  accountId: string,
  url: string,
  init?: { method?: string; body?: BodyInit; contentType?: string; query?: Record<string, string | undefined> },
): Promise<Response> {
  const u = new URL(url);
  for (const [k, v] of Object.entries(init?.query ?? {})) if (v !== undefined) u.searchParams.set(k, v);
  const res = await fetch(u, {
    method: init?.method ?? "GET",
    headers: {
      authorization: `Bearer ${await accessToken(accountId)}`,
      ...(init?.contentType ? { "content-type": init.contentType } : {}),
    },
    body: init?.body,
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    const status = res.status === 404 ? 404 : res.status === 400 ? 400 : res.status === 403 ? 403 : 502;
    throw new GoogleApiError(`Google Drive: ${json.error?.message ?? `HTTP ${res.status}`}`, status);
  }
  return res;
}

const json = async <T>(r: Response) => (await r.json()) as T;

export async function searchFiles(
  accountId: string,
  opts: { query?: string; kind?: DriveKind; folderId?: string; max?: number },
) {
  const n = Math.min(Math.max(1, Math.floor(opts.max ?? 25) || 25), 100);
  const r = await json<{ files?: ApiFile[] }>(
    await drive(accountId, `${DRIVE_API}/files`, {
      query: {
        q: buildQuery({ text: opts.query, kind: opts.kind, folderId: opts.folderId }),
        pageSize: String(n),
        orderBy: opts.query?.trim() ? undefined : "modifiedTime desc",
        fields: `files(${FILE_FIELDS})`,
        includeItemsFromAllDrives: "true",
        supportsAllDrives: "true",
        corpora: "allDrives",
      },
    }),
  );
  return (r.files ?? []).map(summarizeFile);
}

async function meta(accountId: string, fileId: string): Promise<ApiFile> {
  return json<ApiFile>(
    await drive(accountId, `${DRIVE_API}/files/${encodeURIComponent(fileIdOf(fileId))}`, {
      query: { fields: FILE_FIELDS, supportsAllDrives: "true" },
    }),
  );
}

/** A file's text, a slice at a time: Docs/Sheets/Slides exported, text files as they are. */
export async function readFile(accountId: string, opts: { fileId: string; offset?: number }) {
  const f = await meta(accountId, opts.fileId);
  const plan = readPlan(f.mimeType);
  if (!plan) {
    throw new GoogleApiError(
      `"${f.name}" (${f.mimeType}) has no text to read here. Download it instead${f.mimeType === FOLDER_MIME ? " — or, for a folder, search inside it with folderId" : ""}.`,
      400,
    );
  }
  const res =
    "export" in plan
      ? await drive(accountId, `${DRIVE_API}/files/${encodeURIComponent(f.id)}/export`, { query: { mimeType: plan.export } })
      : await drive(accountId, `${DRIVE_API}/files/${encodeURIComponent(f.id)}`, { query: { alt: "media", supportsAllDrives: "true" } });
  const text = await res.text();
  return { file: summarizeFile(f), ...sliceText(text, opts.offset) };
}

/** A file's bytes (Google formats exported to Office), for saving on a computer. */
export async function downloadFile(accountId: string, fileId: string) {
  const f = await meta(accountId, fileId);
  const plan = downloadPlan(f.mimeType);
  if (!plan) throw new GoogleApiError(`"${f.name}" (${f.mimeType}) cannot be downloaded.`, 400);
  if (f.size && Number(f.size) > MAX_DOWNLOAD_BYTES) {
    throw new GoogleApiError(`"${f.name}" is ${Math.round(Number(f.size) / 1048576)} MB; the limit is 25 MB. Share its link instead.`, 400);
  }
  const res =
    "export" in plan
      ? await drive(accountId, `${DRIVE_API}/files/${encodeURIComponent(f.id)}/export`, { query: { mimeType: plan.export } })
      : await drive(accountId, `${DRIVE_API}/files/${encodeURIComponent(f.id)}`, { query: { alt: "media", supportsAllDrives: "true" } });
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_DOWNLOAD_BYTES) throw new GoogleApiError(`"${f.name}" is over 25 MB once exported.`, 400);
  return {
    name: safeFileName(f.name, "export" in plan ? plan.ext : ""),
    mimeType: "export" in plan ? plan.export : f.mimeType,
    base64: bytes.toString("base64"),
    size: bytes.length,
  };
}

export async function createFolder(accountId: string, opts: { name: string; parentId?: string }) {
  const f = await json<ApiFile>(
    await drive(accountId, `${DRIVE_API}/files`, {
      method: "POST",
      contentType: "application/json",
      body: JSON.stringify({ name: opts.name, mimeType: FOLDER_MIME, parents: opts.parentId ? [fileIdOf(opts.parentId)] : undefined }),
      query: { fields: FILE_FIELDS, supportsAllDrives: "true" },
    }),
  );
  return summarizeFile(f);
}

const GOOGLE_FORMAT: Record<string, string> = {
  document: "application/vnd.google-apps.document",
  spreadsheet: "application/vnd.google-apps.spreadsheet",
  presentation: "application/vnd.google-apps.presentation",
};

/**
 * A new file from bytes (an upload) or text (written by the bot). `convertTo`
 * makes Drive turn it into a Google Doc/Sheet/Slides — Markdown or plain text
 * into a Doc, CSV into a Sheet.
 */
export async function createFile(
  accountId: string,
  opts: {
    name: string;
    mimeType: string;
    data: Buffer;
    folderId?: string;
    convertTo?: "document" | "spreadsheet" | "presentation";
    description?: string;
  },
) {
  if (!opts.name.trim()) throw new DriveInputError("a file needs a name");
  if (opts.data.length > MAX_DOWNLOAD_BYTES) throw new DriveInputError("the file is over 25 MB");
  const metadata = {
    name: opts.name.trim(),
    mimeType: opts.convertTo ? GOOGLE_FORMAT[opts.convertTo] : undefined,
    parents: opts.folderId ? [fileIdOf(opts.folderId)] : undefined,
    description: opts.description,
  };
  const boundary = "nexux" + Math.random().toString(36).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`),
    Buffer.from(`--${boundary}\r\ncontent-type: ${opts.mimeType}\r\n\r\n`),
    opts.data,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const f = await json<ApiFile>(
    await drive(accountId, `${DRIVE_UPLOAD_API}/files`, {
      method: "POST",
      contentType: `multipart/related; boundary=${boundary}`,
      body: new Uint8Array(body),
      query: { uploadType: "multipart", fields: FILE_FIELDS, supportsAllDrives: "true" },
    }),
  );
  return summarizeFile(f);
}
