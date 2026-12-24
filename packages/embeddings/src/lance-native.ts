import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/**
 * LanceDB's native module, when it does not ship with the app. The
 * Bun-compiled server (apps/web/scripts/compile-bun.ts) leaves it out — ~93 MB
 * that only the semantic index uses — and describes it in
 * NEXUX_LANCEDB_NATIVE: the npm package it comes from, its version and the
 * lockfile's integrity for it, and the file the executable loads it from.
 * Settings downloads it on demand. Node builds and dev carry LanceDB in
 * node_modules, so the variable is unset there.
 */
export interface LanceNativeSpec {
  package: string;
  version: string;
  integrity: string;
  file: string;
}

export type LanceNativeState = "bundled" | "installed" | "missing";

export interface LanceInstallProgress {
  total?: number;
  completed: number;
}

export function lanceNativeSpec(env: NodeJS.ProcessEnv = process.env): LanceNativeSpec | null {
  const raw = env.NEXUX_LANCEDB_NATIVE;
  if (!raw) return null;
  const spec = JSON.parse(raw) as Partial<LanceNativeSpec>;
  if (!spec.package || !spec.version || !spec.integrity?.startsWith("sha512-") || !spec.file) {
    throw new Error("NEXUX_LANCEDB_NATIVE needs package, version, a sha512 integrity and file");
  }
  return spec as LanceNativeSpec;
}

export function lanceNativeState(spec: LanceNativeSpec | null = lanceNativeSpec()): LanceNativeState {
  if (!spec) return "bundled";
  return fs.existsSync(spec.file) ? "installed" : "missing";
}

/** The registry's tarball URL: @scope/name@1.2.3 → …/@scope/name/-/name-1.2.3.tgz */
export function lanceTarballUrl(spec: Pick<LanceNativeSpec, "package" | "version">): string {
  const name = spec.package.split("/").pop();
  return `https://registry.npmjs.org/${spec.package}/-/${name}-${spec.version}.tgz`;
}

/** One file out of a gzipped tar (npm packs plain ustar), or null. */
export function extractFromTgz(tgz: Buffer, wanted: string): Buffer | null {
  const tar = zlib.gunzipSync(tgz);
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start: number, length: number) =>
      header.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "");
    const prefix = field(345, 155);
    const name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const size = parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1);
    offset += 512;
    if (name === wanted && (type === "0" || type === "")) return Buffer.from(tar.subarray(offset, offset + size));
    offset += Math.ceil(size / 512) * 512;
  }
  return null;
}

let installing: Promise<void> | null = null;

/**
 * Downloads the package, checks it against the integrity the build pinned and
 * puts its .node where the executable loads it from. A second call while one
 * runs waits for it.
 */
export function installLanceNative(
  spec: LanceNativeSpec,
  onProgress: (p: LanceInstallProgress) => void = () => {},
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  installing ??= download(spec, onProgress, fetchImpl).finally(() => {
    installing = null;
  });
  return installing;
}

async function download(
  spec: LanceNativeSpec,
  onProgress: (p: LanceInstallProgress) => void,
  fetchImpl: typeof fetch,
): Promise<void> {
  const url = lanceTarballUrl(spec);
  const res = await fetchImpl(url);
  if (!res.ok || !res.body) throw new Error(`Downloading ${spec.package}@${spec.version} failed: HTTP ${res.status}`);
  const total = Number(res.headers.get("content-length")) || undefined;
  const hash = crypto.createHash("sha512");
  const chunks: Buffer[] = [];
  let completed = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    hash.update(chunk);
    chunks.push(chunk);
    completed += chunk.length;
    onProgress({ total, completed });
  }
  const integrity = `sha512-${hash.digest("base64")}`;
  if (integrity !== spec.integrity) {
    throw new Error(`${spec.package}@${spec.version} does not match the integrity this build expects`);
  }
  const binary = extractFromTgz(Buffer.concat(chunks), `package/${path.basename(spec.file)}`);
  if (!binary) throw new Error(`${spec.package}@${spec.version} has no ${path.basename(spec.file)}`);

  // Written beside its final name and renamed, so a half-written file is
  // never taken for an installed one.
  const dir = path.dirname(spec.file);
  fs.mkdirSync(dir, { recursive: true });
  const partial = `${spec.file}.${process.pid}.partial`;
  try {
    fs.writeFileSync(partial, binary, { mode: 0o755 });
    fs.renameSync(partial, spec.file);
  } finally {
    fs.rmSync(partial, { force: true });
  }
}
