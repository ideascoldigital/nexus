/**
 * Compiles the dashboard into a single executable with Bun's ahead-of-time
 * compiler (`bun compile`, experimental, Bun >= 1.5). specs/11-bun-distribution.md.
 *
 *   bun scripts/compile-bun.ts [--skip-build] [--out <file>]
 *
 * The executable is Next's standalone server with `.next`, `public` and the
 * migrations embedded. Two native modules do not work under Bun and are
 * resolved to shims instead: better-sqlite3 (a V8 C++ addon Bun cannot load,
 * oven-sh/bun#4290) to bun:sqlite, and node-pty (loads, but an interactive
 * shell's output never arrives) to Bun.Terminal.
 *
 * It compiles from a copy of the standalone output that is deleted afterwards:
 * an executable that still read files from the build tree would pass a test
 * on this machine and fail on any other.
 *
 * The desktop app ships it as its sidecar with `pnpm tauri:build --bun`
 * (apps/native, D-141).
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// What this script uses of Bun, so it typechecks with the app (no @types/bun).
interface BunPluginBuild {
  onResolve(
    options: { filter: RegExp },
    callback: (args: { path: string }) => { path: string; namespace?: string },
  ): void;
  onLoad(
    options: { filter: RegExp; namespace: string },
    callback: (args: { path: string }) => { contents: string; loader: "js" },
  ): void;
}
declare const Bun: {
  version: string;
  semver: { satisfies(version: string, range: string): boolean };
  Glob: new (pattern: string) => { scanSync(options: { cwd: string }): Iterable<string> };
  build(config: {
    entrypoints: string[];
    compile: { outfile: string; aot: boolean; functionSource: boolean; assets: string[] };
    plugins: { name: string; setup(build: BunPluginBuild): void }[];
  }): Promise<{ success: boolean; logs: { level: string }[] }>;
};

const WEB_DIR = path.resolve(__dirname, "..");
const WORKSPACE_ROOT = path.resolve(WEB_DIR, "../..");
const MIGRATIONS = path.join(WORKSPACE_ROOT, "packages/db/prisma/migrations");
const SHIMS: Record<string, string> = {
  "better-sqlite3": path.join(WORKSPACE_ROOT, "packages/db/src/better-sqlite3-bun.ts"),
  "node-pty": path.join(WORKSPACE_ROOT, "packages/terminal/src/node-pty-bun.ts"),
};

/**
 * LanceDB's native module for this platform (~93 MB, only the semantic index
 * uses it) stays out of the executable, which downloads it on demand
 * (packages/embeddings/src/lance-native.ts). The lockfile pins the version
 * and the integrity the download is checked against. Null where the lockfile
 * has no build for this platform (Intel Macs): the module is then left as the
 * bundler finds it.
 */
function lanceNativePackage() {
  const suffix = process.platform === "linux" ? `linux-${process.arch}-gnu` : `${process.platform}-${process.arch}`;
  const name = `@lancedb/lancedb-${suffix}`;
  const lock = readFileSync(path.join(WORKSPACE_ROOT, "pnpm-lock.yaml"), "utf8");
  const entry = (pkg: string) =>
    lock.match(new RegExp(`^  '${pkg}@([^']+)':\\n    resolution: \\{integrity: (sha512-[^}]+)\\}`, "m"));
  const native = entry(name);
  const main = entry("@lancedb/lancedb");
  if (!native || native[1] !== main?.[1]) return null;
  return { package: name, version: native[1], integrity: native[2], binary: `lancedb.${suffix}.node` };
}

const args = process.argv.slice(2);
const skipBuild = args.includes("--skip-build");
const outIndex = args.indexOf("--out");
const outfile = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(WEB_DIR, "dist/nexus"));

if (!Bun.semver.satisfies(Bun.version, ">=1.5.0")) {
  console.error(`bun compile needs Bun >= 1.5.0; this is ${Bun.version}`);
  process.exit(1);
}

// pnpm's scripts point NODE_PATH at the workspace's whole store, and the
// bundler resolves through it: modules the standalone copy left out came back
// from the workspace (+42 MB, and code the copy never vetted). Bun reads it
// at startup, so deleting it here is too late: run again without it.
if (process.env.NODE_PATH) {
  const env = { ...process.env };
  delete env.NODE_PATH;
  process.exit(spawnSync(process.execPath, process.argv.slice(1), { stdio: "inherit", env }).status ?? 1);
}

if (!skipBuild) {
  const build = spawnSync("pnpm", ["exec", "next", "build", "--webpack"], {
    cwd: WEB_DIR,
    stdio: "inherit",
    env: { ...process.env, NEXUX_BUILD_TARGET: "native" },
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const stage = mkdtempSync(path.join(os.tmpdir(), "nexux-compile-"));
try {
  // pnpm's node_modules is symlinks; copied as they are they still resolve
  // inside the copy.
  cpSync(path.join(WEB_DIR, ".next/standalone"), stage, { recursive: true, verbatimSymlinks: true });
  const app = path.join(stage, "apps/web");
  cpSync(path.join(WEB_DIR, ".next/static"), path.join(app, ".next/static"), { recursive: true });
  cpSync(path.join(WEB_DIR, "public"), path.join(app, "public"), { recursive: true });
  cpSync(MIGRATIONS, path.join(app, "migrations"), { recursive: true });

  // Defaults the native shell passes as env (src-tauri/src/lib.rs), so the
  // executable runs on its own. Loopback only: Nexus is local-first.
  //
  // The server part is apps/native's start.js (build-sidecar.ts), not Next's
  // server.js: server.js turns PORT=0 into 3000 and never names the port it
  // bound, and the native shell launches with PORT=0 and waits for
  // "[nexux] listening on <port>".
  // As build-sidecar.ts's build-info.json: CI's tag builds pass NEXUX_VERSION,
  // and only those are releases, which update themselves.
  const lance = lanceNativePackage();
  if (!lance) console.warn("no LanceDB build for this platform in the lockfile: the semantic index stays as bundled");
  const buildInfo = {
    version:
      process.env.NEXUX_VERSION?.replace(/^v/, "") ||
      (JSON.parse(readFileSync(path.join(WEB_DIR, "package.json"), "utf8")) as { version: string }).version,
    gitSha:
      process.env.NEXUX_GIT_SHA ||
      spawnSync("git", ["rev-parse", "HEAD"], { cwd: WORKSPACE_ROOT, encoding: "utf8" }).stdout?.trim() ||
      null,
    builtAt: new Date().toISOString(),
    release: Boolean(process.env.NEXUX_VERSION),
  };
  writeFileSync(
    path.join(app, "entry.cjs"),
    `// \`<executable> -e <code> [args]\` runs code as \`node -e\` would. Nexus runs
// scripts on its own runtime (lib/nexus-apps.ts: the clean-environment MCP
// launcher, the WhatsApp server), and process.execPath is this executable,
// which has no Bun command line to do it (BUN_BE_BUN fails with --aot). The
// code may only load what is compiled in: child_process is named here so it is.
if (process.argv[2] === "-e") {
  require("node:child_process");
  const code = process.argv[3];
  process.argv = [process.execPath, ...process.argv.slice(4)];
  require("vm").runInThisContext(
    \`(function (require, module, exports, __filename, __dirname) {\${code}\\n})\`,
    { filename: "[eval]" },
  )(require, module, exports, "[eval]", process.cwd());
  return;
}

const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const requiredServerFiles = require("./.next/required-server-files.json");
const buildInfo = ${JSON.stringify(buildInfo)};
const lance = ${JSON.stringify(lance)};

if (!process.env.DATABASE_URL) {
  const dataDir = process.env.NEXUX_DATA_DIR || path.join(os.homedir(), ".nexux");
  fs.mkdirSync(dataDir, { recursive: true });
  process.env.DATABASE_URL = "file:" + path.join(dataDir, "nexux.db");
}
// Where LanceDB's native module is downloaded to and loaded from, as the
// build pinned it (packages/embeddings/src/lance-native.ts).
if (lance) {
  const dataDir = process.env.NEXUX_DATA_DIR || path.join(os.homedir(), ".nexux");
  const { binary, ...spec } = lance;
  const folder = spec.package.replace("@lancedb/", "") + "-" + spec.version;
  process.env.NEXUX_LANCEDB_NATIVE = JSON.stringify({ ...spec, file: path.join(dataDir, "modules", folder, binary) });
}
if (!process.env.NEXUX_MIGRATIONS_DIR || !fs.existsSync(process.env.NEXUX_MIGRATIONS_DIR)) {
  process.env.NEXUX_MIGRATIONS_DIR = path.join(__dirname, "migrations");
}
// The shell sets NEXUX_SHELL; on its own the executable is not the desktop app.
if (process.env.NEXUX_SHELL === "native") process.env.NEXUX_NATIVE = "1";
// The bundle's own identity wins over the environment, as in start.js.
process.env.NEXUX_VERSION = buildInfo.version;
if (buildInfo.gitSha) process.env.NEXUX_GIT_SHA = buildInfo.gitSha;
process.env.NEXUX_BUILT_AT = buildInfo.builtAt;
delete process.env.NEXUX_RELEASE_BUILD;
if (buildInfo.release) process.env.NEXUX_RELEASE_BUILD = "1";
process.env.NODE_ENV = "production";
process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(requiredServerFiles.config);

const hostname = process.env.HOSTNAME || "127.0.0.1";
const port = parseInt(process.env.PORT ?? "3030", 10);
// PORT=0 tries the last port bound first, as start.js does (D-118).
const portFile = port === 0 && process.env.NEXUX_DATA_DIR ? path.join(process.env.NEXUX_DATA_DIR, "sidecar-port") : null;
let preferred = 0;
try {
  const last = parseInt(fs.readFileSync(portFile, "utf8").trim(), 10);
  if (last >= 1024 && last <= 65535) preferred = last;
} catch {}

function listen(server, p) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(p, hostname, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

(async () => {
  const server = http.createServer();
  if (preferred) await listen(server, preferred).catch(() => listen(server, 0));
  else await listen(server, port);
  const boundPort = server.address().port;
  if (portFile) {
    try {
      fs.writeFileSync(portFile, String(boundPort));
    } catch {}
  }
  process.env.PORT = String(boundPort);
  const next = require("next");
  const app = next({ dev: false, dir: __dirname, hostname, port: boundPort, conf: requiredServerFiles.config });
  const handler = app.getRequestHandler();
  await app.prepare();
  server.on("request", (req, res) => handler(req, res));
  console.log(\`[nexux] listening on \${boundPort}\`);
  console.log(\`Nexus listening on http://\${hostname}:\${boundPort}\`);
})().catch((err) => {
  console.error("[nexus] fatal:", err);
  process.exit(1);
});
`,
  );

  // Next loads each route's server chunk by a path computed at run time, so
  // every chunk has to be an entry point to be compiled in.
  const chunks = [...new Bun.Glob(".next/server/**/*.js").scanSync({ cwd: app })];
  // Embedded as files: the rest of .next, less the chunks (compiled in above)
  // and the *.nft.json traces, which only `next build` reads to copy the
  // standalone tree. Together they were ~46 MB of the executable. The
  // *manifest.js chunks stay as files too: Next reads them off disk and
  // evaluates them in a vm context rather than requiring them, and a page
  // without its client reference manifest fails to render.
  const nextFiles = [...new Bun.Glob(".next/**/*").scanSync({ cwd: app })].filter(
    (f) => !f.endsWith(".nft.json") && !(f.startsWith(".next/server/") && f.endsWith(".js") && !/manifest[^/]*\.js$/.test(f)),
  );
  process.chdir(app);
  const result = await Bun.build({
    entrypoints: ["./entry.cjs", ...chunks.map((c) => `./${c}`)],
    // Without every function's source text: 52 MB less, and fn.toString()
    // returns "[native code]", which nothing in the server relies on (all
    // routes, the terminal and the -e scripts checked). Startup and memory
    // are the same. --bytecode does not apply: it feeds the JIT, which an
    // --aot executable does not have.
    compile: { outfile, aot: true, functionSource: false, assets: [...nextFiles, "public", "migrations"] },
    plugins: [
      {
        name: "nexux-bun-shims",
        setup(build) {
          build.onResolve({ filter: /^(better-sqlite3|node-pty)$/ }, ({ path: name }) => ({
            path: SHIMS[name],
          }));
          // sharp (with libvips, ~17 MB) only serves /_next/image, which the
          // native build turns off (images.unoptimized). Next requires it in a
          // try, so a module that throws is the same as sharp not installed.
          // Loaded from the download instead of compiled in. Only evaluated
          // once the file is there: loadLance() checks first.
          if (lance) {
            const pkg = new RegExp(`^${lance.package.replace(/[/.-]/g, "\\$&")}$`);
            build.onResolve({ filter: pkg }, ({ path: name }) => ({ path: name, namespace: "nexux-lancedb" }));
            build.onLoad({ filter: /.*/, namespace: "nexux-lancedb" }, () => ({
              contents: "process.dlopen(module, JSON.parse(process.env.NEXUX_LANCEDB_NATIVE).file);",
              loader: "js",
            }));
          }
          build.onResolve({ filter: /^sharp$/ }, ({ path: name }) => ({ path: name, namespace: "nexux-absent" }));
          build.onLoad({ filter: /.*/, namespace: "nexux-absent" }, ({ path: name }) => ({
            contents: `throw new Error(${JSON.stringify(`${name} is not in this executable`)});`,
            loader: "js",
          }));
        },
      },
    ],
  });
  for (const log of result.logs) if (log.level === "error") console.error(String(log));
  if (!result.success) process.exit(1);
  console.log(`compiled → ${outfile}`);
} finally {
  process.chdir(WEB_DIR);
  rmSync(stage, { recursive: true, force: true });
}
