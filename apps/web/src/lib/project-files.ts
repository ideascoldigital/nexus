// Reading a project's own folders for the project chat (spec 39): list a
// folder or read a text file inside one of the project's repositories —
// nothing outside them (symlinks resolved), and never what holds secrets
// (.env files, private keys, credential files, .git internals). Read-only.

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

/** The Files surface opens a file whole up to this; past it, the head, read-only. */
export const MAX_READ_BYTES = 1024 * 1024;
const MAX_ENTRIES = 500;

/** Files whose content is a secret: listed (marked), never read. Pure. */
export function isSecretFile(relPath: string): boolean {
  const parts = relPath.split(/[\\/]/).filter(Boolean);
  if (parts.includes(".git")) return true;
  const name = (parts.at(-1) ?? "").toLowerCase();
  if (/^\.env(\..+)?$/.test(name) && !/\.(example|sample|template|dist)$/.test(name)) return true;
  if (/\.(pem|key|p12|pfx|keystore|jks|ppk|kdbx|tfstate|tfvars)$/.test(name)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(name)) return true;
  return [
    ".npmrc",
    ".netrc",
    ".pypirc",
    ".pgpass",
    ".htpasswd",
    "credentials",
    "credentials.json",
    "serviceaccountkey.json",
    "secrets.json",
    "secrets.yml",
    "secrets.yaml",
    ".dockercfg",
    "auth.json",
  ].includes(name);
}

export class ProjectFileError extends Error {}

/**
 * `rel` inside `root`, with every symlink resolved; throws when it leaves the
 * root or does not exist.
 */
export async function resolveInside(root: string, rel: string): Promise<{ abs: string; rel: string }> {
  if (rel.includes("\0")) throw new ProjectFileError("Bad path");
  const realRoot = await fs.realpath(root).catch(() => {
    throw new ProjectFileError("The repository's folder is not on this machine");
  });
  const wanted = path.resolve(realRoot, rel.replace(/^[/\\]+/, ""));
  const real = await fs.realpath(wanted).catch(() => {
    throw new ProjectFileError(`"${rel}" does not exist`);
  });
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
    throw new ProjectFileError("That path is outside the project");
  }
  return { abs: real, rel: path.relative(realRoot, real) || "." };
}

export type ProjectFileEntry = { name: string; dir: boolean; size: number; secret?: true };

export async function listProjectDir(root: string, rel: string) {
  const { abs, rel: clean } = await resolveInside(root, rel || ".");
  const stat = await fs.stat(abs);
  if (!stat.isDirectory()) throw new ProjectFileError(`"${clean}" is a file; read it instead`);
  if (clean !== "." && isSecretFile(clean)) throw new ProjectFileError("That folder is not shown here");
  const dirents = await fs.readdir(abs, { withFileTypes: true });
  const entries: ProjectFileEntry[] = [];
  for (const d of dirents.slice(0, MAX_ENTRIES)) {
    const childRel = clean === "." ? d.name : path.join(clean, d.name);
    const dir = d.isDirectory();
    const size = dir ? 0 : await fs.stat(path.join(abs, d.name)).then((s) => s.size).catch(() => 0);
    entries.push({ name: d.name, dir, size, ...(isSecretFile(childRel) ? { secret: true as const } : {}) });
  }
  entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  return { path: clean, entries, truncated: dirents.length > MAX_ENTRIES };
}

export async function readProjectFile(root: string, rel: string) {
  const { abs, rel: clean } = await resolveInside(root, rel);
  if (isSecretFile(clean)) throw new ProjectFileError(`"${clean}" may hold secrets, so it is not shown here`);
  const stat = await fs.stat(abs);
  if (stat.isDirectory()) throw new ProjectFileError(`"${clean}" is a folder; list it instead`);
  const handle = await fs.open(abs, "r");
  try {
    const buf = Buffer.alloc(Math.min(stat.size, MAX_READ_BYTES));
    await handle.read(buf, 0, buf.length, 0);
    if (buf.includes(0)) return { path: clean, size: stat.size, binary: true as const };
    return {
      path: clean,
      size: stat.size,
      content: buf.toString("utf8"),
      truncated: stat.size > MAX_READ_BYTES,
      version: fileVersion(stat),
    };
  } finally {
    await handle.close();
  }
}

/** What a file looked like when read: saving over a different one is a conflict. Pure. */
export function fileVersion(stat: { mtimeMs: number; size: number }): string {
  return `${Math.floor(stat.mtimeMs)}:${stat.size}`;
}

/** A chunk the chat can take in one go: Claude Code moves a bigger tool result to a file it then cannot open. */
export const CHAT_CHUNK_BYTES = 12 * 1024;
const MAX_EDIT_BYTES = 5 * 1024 * 1024;

/**
 * Lines `offset`.. of a text file (1-based), as many as fit in one chat-sized
 * chunk (at most `limit`), numbered so the chat can say where it is.
 */
export async function readProjectFileLines(root: string, rel: string, offset = 1, limit = 2000) {
  const { abs, rel: clean } = await resolveInside(root, rel);
  if (isSecretFile(clean)) throw new ProjectFileError(`"${clean}" may hold secrets, so it is not shown here`);
  const stat = await fs.stat(abs);
  if (stat.isDirectory()) throw new ProjectFileError(`"${clean}" is a folder; list it instead`);
  if (stat.size > MAX_EDIT_BYTES) throw new ProjectFileError(`"${clean}" is too big to read (${stat.size} bytes)`);
  const buf = await fs.readFile(abs);
  if (buf.includes(0)) return { path: clean, size: stat.size, binary: true as const };
  const lines = buf.toString("utf8").split("\n");
  const start = Math.max(1, Math.floor(offset));
  const out: string[] = [];
  let bytes = 0;
  for (let i = start - 1; i < lines.length && out.length < Math.max(1, limit); i++) {
    const line = `${i + 1}\t${lines[i]}`;
    if (out.length > 0 && bytes + line.length > CHAT_CHUNK_BYTES) break;
    out.push(line);
    bytes += line.length + 1;
  }
  const end = start + out.length - 1;
  return {
    path: clean,
    totalLines: lines.length,
    fromLine: start,
    toLine: end,
    ...(end < lines.length ? { next: `call again with offset ${end + 1} for the rest` } : {}),
    content: out.join("\n"),
  };
}

/** Where a file may be written: inside the root, not a secret, its nearest existing folder inside too. */
async function writableTarget(root: string, rel: string): Promise<{ abs: string; rel: string }> {
  if (rel.includes("\0") || !rel.trim()) throw new ProjectFileError("Bad path");
  const realRoot = await fs.realpath(root).catch(() => {
    throw new ProjectFileError("The repository's folder is not on this machine");
  });
  const wanted = path.resolve(realRoot, rel.replace(/^[/\\]+/, ""));
  const clean = path.relative(realRoot, wanted);
  if (clean.startsWith("..") || path.isAbsolute(clean) || !clean) throw new ProjectFileError("That path is outside the project");
  if (isSecretFile(clean)) throw new ProjectFileError(`"${clean}" may hold secrets, so it cannot be written from here`);
  // An existing file (or symlink) must really be inside; a new one's nearest existing folder must be.
  let probe = wanted;
  for (;;) {
    const real = await fs.realpath(probe).catch(() => null);
    if (real) {
      if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw new ProjectFileError("That path is outside the project");
      if (probe === wanted && (await fs.stat(real)).isDirectory()) throw new ProjectFileError(`"${clean}" is a folder`);
      return { abs: probe === wanted ? real : wanted, rel: clean };
    }
    probe = path.dirname(probe);
  }
}

/** Create or overwrite a text file inside the project (folders made as needed). */
export async function writeProjectFile(root: string, rel: string, content: string) {
  if (Buffer.byteLength(content) > MAX_EDIT_BYTES) throw new ProjectFileError("That content is too big");
  const { abs, rel: clean } = await writableTarget(root, rel);
  const existed = await fs.stat(abs).then(() => true).catch(() => false);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, "utf8");
  return { path: clean, created: !existed, bytes: Buffer.byteLength(content) };
}

/** Replace exact text in a file: once (it must be unique) or everywhere with `all`. */
export async function editProjectFile(root: string, rel: string, oldText: string, newText: string, all = false) {
  if (!oldText) throw new ProjectFileError("oldText must not be empty");
  if (oldText === newText) throw new ProjectFileError("oldText and newText are the same");
  const { abs, rel: clean } = await writableTarget(root, rel);
  const stat = await fs.stat(abs).catch(() => null);
  if (!stat) throw new ProjectFileError(`"${clean}" does not exist; write it instead`);
  if (stat.size > MAX_EDIT_BYTES) throw new ProjectFileError(`"${clean}" is too big to edit`);
  const buf = await fs.readFile(abs);
  if (buf.includes(0)) throw new ProjectFileError(`"${clean}" is a binary file`);
  const text = buf.toString("utf8");
  const count = text.split(oldText).length - 1;
  if (count === 0) throw new ProjectFileError(`oldText was not found in "${clean}" — read the file again and copy it exactly`);
  if (count > 1 && !all) {
    throw new ProjectFileError(`oldText appears ${count} times in "${clean}" — add surrounding lines to make it unique, or pass all: true`);
  }
  await fs.writeFile(abs, all ? text.split(oldText).join(newText) : text.replace(oldText, () => newText), "utf8");
  return { path: clean, replaced: all ? count : 1 };
}

export class FileConflictError extends ProjectFileError {}

/**
 * Save from the Files surface: like `writeProjectFile`, but when `version`
 * (from the read) no longer matches the file on disk — the chat or another
 * editor changed it meanwhile — nothing is written.
 */
export async function saveProjectFile(root: string, rel: string, content: string, version?: string | null) {
  const { abs } = await writableTarget(root, rel);
  if (version) {
    const stat = await fs.stat(abs).catch(() => null);
    if (stat && fileVersion(stat) !== version) {
      throw new FileConflictError(`"${rel}" changed on disk since it was opened`);
    }
  }
  const written = await writeProjectFile(root, rel, content);
  return { ...written, version: fileVersion(await fs.stat(abs)) };
}

export type FileSearchHit = { path: string; line: number; text: string };

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", ".turbo", "coverage", "target", ".venv", "__pycache__"]);
const MAX_NAME_HITS = 200;
const MAX_CONTENT_HITS = 400;
const MAX_HITS_PER_FILE = 20;
const MAX_SCAN_FILES = 20_000;

function run(cmd: string, args: string[], cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, maxBuffer: 16 * 1024 * 1024, timeout: 15_000 }, (err, stdout) => {
      // grep exits 1 when nothing matched: an answer, not a failure.
      const code = (err as { code?: unknown } | null)?.code;
      if (err && code !== 1) resolve(null);
      else resolve(stdout);
    });
  });
}

/** The repo's files, as git sees them (ignored ones left out), or by walking it. */
async function projectFileList(root: string): Promise<string[]> {
  const git = await run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], root);
  if (git !== null) return git.split("\0").filter(Boolean).slice(0, MAX_SCAN_FILES);
  const out: string[] = [];
  const walk = async (rel: string) => {
    if (out.length >= MAX_SCAN_FILES) return;
    const dirents = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
    for (const d of dirents) {
      const child = rel ? path.join(rel, d.name) : d.name;
      if (d.isDirectory()) {
        if (!SKIP_DIRS.has(d.name)) await walk(child);
      } else if (d.isFile()) out.push(child);
      if (out.length >= MAX_SCAN_FILES) return;
    }
  };
  await walk("");
  return out;
}

/**
 * `path\0line\0text` (git grep -z) or `path\0line:text` (grep -Z) → hits,
 * at most a few per file and secrets left out. Pure.
 */
export function parseGrepHits(stdout: string, max = MAX_CONTENT_HITS): FileSearchHit[] {
  const hits: FileSearchHit[] = [];
  const perFile = new Map<string, number>();
  for (const raw of stdout.split("\n")) {
    const cut = raw.indexOf("\0");
    if (cut < 0) continue;
    const file = raw.slice(0, cut).replace(/^\.\//, "");
    const m = raw.slice(cut + 1).match(/^(\d+)[\0:]([\s\S]*)$/);
    if (!m || isSecretFile(file)) continue;
    const n = perFile.get(file) ?? 0;
    if (n >= MAX_HITS_PER_FILE) continue;
    perFile.set(file, n + 1);
    hits.push({ path: file, line: Number(m[1]), text: m[2]!.slice(0, 240) });
    if (hits.length >= max) break;
  }
  return hits;
}

/** Files whose path holds `query`, those whose name does first. Pure. */
export function matchFileNames(files: string[], query: string, max = MAX_NAME_HITS): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored: { f: string; score: number }[] = [];
  for (const f of files) {
    const lower = f.toLowerCase();
    const base = lower.slice(lower.lastIndexOf("/") + 1);
    const score = base === q ? 0 : base.startsWith(q) ? 1 : base.includes(q) ? 2 : lower.includes(q) ? 3 : -1;
    if (score >= 0) scored.push({ f, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.f.length - b.f.length || a.f.localeCompare(b.f))
    .slice(0, max)
    .map((s) => s.f);
}

/** Every file in a repository (as git sees it, untracked included), secrets left out: what ⌘P searches. */
export async function listAllProjectFiles(root: string): Promise<{ files: string[]; capped: boolean }> {
  const realRoot = await fs.realpath(root).catch(() => {
    throw new ProjectFileError("The repository's folder is not on this machine");
  });
  const files = await projectFileList(realRoot);
  return { files: files.filter((f) => !isSecretFile(f)), capped: files.length >= MAX_SCAN_FILES };
}

/** Find files by name and lines by content inside a repository. Case-insensitive, literal. */
export async function searchProjectFiles(root: string, query: string): Promise<{ names: string[]; matches: FileSearchHit[] }> {
  const q = query.trim();
  if (!q) return { names: [], matches: [] };
  if (q.length > 200 || q.includes("\0")) throw new ProjectFileError("That search is too long");
  const realRoot = await fs.realpath(root).catch(() => {
    throw new ProjectFileError("The repository's folder is not on this machine");
  });
  const files = (await projectFileList(realRoot)).filter((f) => !isSecretFile(f));
  const names = matchFileNames(files, q);

  const git = await run("git", ["grep", "-n", "-I", "-i", "-F", "-z", "--untracked", "--exclude-standard", "-e", q], realRoot);
  if (git !== null) return { names, matches: parseGrepHits(git) };

  // Not a git checkout: read the files ourselves.
  const matches: FileSearchHit[] = [];
  const needle = q.toLowerCase();
  for (const f of files) {
    if (matches.length >= MAX_CONTENT_HITS) break;
    const abs = path.join(realRoot, f);
    const stat = await fs.stat(abs).catch(() => null);
    if (!stat || stat.size > MAX_READ_BYTES) continue;
    const buf = await fs.readFile(abs).catch(() => null);
    if (!buf || buf.includes(0)) continue;
    let inFile = 0;
    const lines = buf.toString("utf8").split("\n");
    for (let i = 0; i < lines.length && inFile < MAX_HITS_PER_FILE && matches.length < MAX_CONTENT_HITS; i++) {
      if (lines[i]!.toLowerCase().includes(needle)) {
        matches.push({ path: f, line: i + 1, text: lines[i]!.slice(0, 240) });
        inFile++;
      }
    }
  }
  return { names, matches };
}
