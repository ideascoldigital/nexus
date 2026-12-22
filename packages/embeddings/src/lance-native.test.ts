import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  extractFromTgz,
  installLanceNative,
  lanceNativeSpec,
  lanceNativeState,
  lanceTarballUrl,
  type LanceNativeSpec,
} from "./lance-native";

const BINARY = "lancedb.test-arch.node";

/** A package tarball as npm packs it: ustar, everything under package/. */
function packTgz(files: Record<string, Buffer | string>): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-lance-pack-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.join(dir, "package", path.dirname(name)), { recursive: true });
      fs.writeFileSync(path.join(dir, "package", name), content);
    }
    const out = path.join(dir, "pkg.tgz");
    execFileSync("tar", ["--format", "ustar", "-czf", out, "-C", dir, "package"], {
      env: { ...process.env, COPYFILE_DISABLE: "1" },
    });
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const integrityOf = (b: Buffer) => `sha512-${crypto.createHash("sha512").update(b).digest("base64")}`;

function specFor(tgz: Buffer, overrides: Partial<LanceNativeSpec> = {}): LanceNativeSpec {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-lance-data-"));
  return {
    package: "@lancedb/lancedb-test-arch",
    version: "1.2.3",
    integrity: integrityOf(tgz),
    file: path.join(dir, "modules", "lancedb-test-arch-1.2.3", BINARY),
    ...overrides,
  };
}

/** Serves body in small chunks, as a download arrives. */
function fakeFetch(body: Buffer, init: { status?: number; length?: boolean } = {}) {
  const calls: string[] = [];
  const impl = (async (url: string | URL | Request) => {
    calls.push(String(url));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < body.length; i += 4096) controller.enqueue(body.subarray(i, i + 4096));
        controller.close();
      },
    });
    const headers: Record<string, string> = init.length === false ? {} : { "content-length": String(body.length) };
    return new Response(stream, { status: init.status ?? 200, headers });
  }) as typeof fetch;
  return { impl, calls };
}

test("lanceNativeSpec is null without NEXUX_LANCEDB_NATIVE", () => {
  assert.equal(lanceNativeSpec({}), null);
});

test("lanceNativeSpec reads what the compiled server sets", () => {
  const spec = { package: "@lancedb/lancedb-x", version: "1.0.0", integrity: "sha512-abc", file: "/d/x.node" };
  assert.deepEqual(lanceNativeSpec({ NEXUX_LANCEDB_NATIVE: JSON.stringify(spec) }), spec);
});

test("lanceNativeSpec refuses a spec without a sha512 integrity", () => {
  const spec = { package: "@lancedb/lancedb-x", version: "1.0.0", integrity: "sha1-abc", file: "/d/x.node" };
  assert.throws(() => lanceNativeSpec({ NEXUX_LANCEDB_NATIVE: JSON.stringify(spec) }), /sha512/);
  assert.throws(() => lanceNativeSpec({ NEXUX_LANCEDB_NATIVE: "{}" }), /needs package/);
});

test("lanceNativeState: bundled without a spec, then missing until the file is there", () => {
  assert.equal(lanceNativeState(null), "bundled");
  const spec = specFor(Buffer.from("x"));
  assert.equal(lanceNativeState(spec), "missing");
  fs.mkdirSync(path.dirname(spec.file), { recursive: true });
  fs.writeFileSync(spec.file, "x");
  assert.equal(lanceNativeState(spec), "installed");
});

test("lanceTarballUrl is the registry's tarball for a scoped package", () => {
  assert.equal(
    lanceTarballUrl({ package: "@lancedb/lancedb-darwin-arm64", version: "0.23.0" }),
    "https://registry.npmjs.org/@lancedb/lancedb-darwin-arm64/-/lancedb-darwin-arm64-0.23.0.tgz",
  );
});

test("extractFromTgz finds one file among others, and null for one that is not there", () => {
  const binary = crypto.randomBytes(5000);
  const tgz = packTgz({ "package.json": "{}", "README.md": "readme", [BINARY]: binary, "lib/other.js": "x" });
  assert.deepEqual(extractFromTgz(tgz, `package/${BINARY}`), binary);
  assert.equal(extractFromTgz(tgz, "package/README.md")?.toString(), "readme");
  assert.equal(extractFromTgz(tgz, "package/absent.node"), null);
});

test("installLanceNative downloads, checks and puts the binary in place, reporting progress", async () => {
  const binary = crypto.randomBytes(20_000);
  const tgz = packTgz({ "package.json": "{}", [BINARY]: binary });
  const spec = specFor(tgz);
  const { impl, calls } = fakeFetch(tgz);
  const progress: { total?: number; completed: number }[] = [];
  await installLanceNative(spec, (p) => progress.push(p), impl);
  assert.deepEqual(calls, [lanceTarballUrl(spec)]);
  assert.deepEqual(fs.readFileSync(spec.file), binary);
  assert.equal(lanceNativeState(spec), "installed");
  assert.ok(progress.length > 1);
  assert.deepEqual(progress.at(-1), { total: tgz.length, completed: tgz.length });
  assert.deepEqual(fs.readdirSync(path.dirname(spec.file)), [BINARY]);
});

test("installLanceNative works without a content-length", async () => {
  const tgz = packTgz({ [BINARY]: "bin" });
  const spec = specFor(tgz);
  const progress: { total?: number; completed: number }[] = [];
  await installLanceNative(spec, (p) => progress.push(p), fakeFetch(tgz, { length: false }).impl);
  assert.equal(progress.at(-1)?.total, undefined);
  assert.equal(fs.readFileSync(spec.file, "utf8"), "bin");
});

test("installLanceNative refuses a download that does not match the pinned integrity", async () => {
  const tgz = packTgz({ [BINARY]: "bin" });
  const spec = specFor(tgz, { integrity: integrityOf(Buffer.from("something else")) });
  await assert.rejects(installLanceNative(spec, undefined, fakeFetch(tgz).impl), /integrity/);
  assert.equal(fs.existsSync(path.dirname(spec.file)), false);
});

test("installLanceNative fails on an HTTP error and on a package without the binary", async () => {
  const tgz = packTgz({ "package.json": "{}" });
  const spec = specFor(tgz);
  await assert.rejects(installLanceNative(spec, undefined, fakeFetch(tgz, { status: 404 }).impl), /HTTP 404/);
  await assert.rejects(installLanceNative(spec, undefined, fakeFetch(tgz).impl), new RegExp(`no ${BINARY}`));
  assert.equal(lanceNativeState(spec), "missing");
});

test("a second install while one runs waits for it instead of downloading again", async () => {
  const tgz = packTgz({ [BINARY]: "bin" });
  const spec = specFor(tgz);
  const { impl, calls } = fakeFetch(tgz);
  await Promise.all([installLanceNative(spec, undefined, impl), installLanceNative(spec, undefined, impl)]);
  assert.equal(calls.length, 1);
  await installLanceNative(spec, undefined, impl);
  assert.equal(calls.length, 2);
});

test("loadLance refuses before importing while the native module is not downloaded", async () => {
  const spec = specFor(Buffer.from("x"));
  const previous = process.env.NEXUX_LANCEDB_NATIVE;
  process.env.NEXUX_LANCEDB_NATIVE = JSON.stringify(spec);
  try {
    const { loadLance, LanceNotInstalledError } = await import("./store");
    await assert.rejects(loadLance(), LanceNotInstalledError);
  } finally {
    if (previous === undefined) delete process.env.NEXUX_LANCEDB_NATIVE;
    else process.env.NEXUX_LANCEDB_NATIVE = previous;
  }
});
