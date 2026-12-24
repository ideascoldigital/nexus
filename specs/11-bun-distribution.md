# Spec: Project distribution with Bun

## Original query

Is it possible to compile the whole project with Bun to make it easily distributable?

## Short answer

Partially. Bun can bundle Next.js, but it does not produce a working single binary for full Next apps.

## Options evaluated

### 1. `bun build` standalone
Fails for Next.js. Next needs its own runtime (SSR, RSC, middleware, image optimization). Bun does not replace `next start`.

### 2. `next build` + `bun` runtime
Viable. Build with normal Next, run with `bun run start`.
- Distributing = `.next/` folder + `node_modules` + `bun`.
- Not single-file.

### 3. Next standalone output (recommended for distribution)
In `next.config.ts`:

```ts
module.exports = { output: 'standalone' }
```

- Generates `.next/standalone/` with `server.js` + minimal deps.
- Run with `bun .next/standalone/server.js`.
- Small size, portable.

### 4. Real single binary
- Tauri/Electron wrapping Next, or
- Migrate to Hono/Elysia + static frontend, which does compile with `bun build --compile`.

## Recommendation for Nexux (local-first, CLI-driven)

Option 3 (`output: 'standalone'`) + install script.
Alternative: Tauri if a native desktop app is required.

## Pending

- ~~Decide the path: standalone vs Tauri.~~ Tauri with a Node sidecar (D-07).
- ~~Test `bun .next/standalone/server.js` with the current stack (Prisma, terminal, MCP).~~ See the update below.
- ~~Verify native binaries (Prisma engine) in distribution.~~ Prisma 7 runs through a driver adapter; the native modules that matter are better-sqlite3 and node-pty.

## Update 2026-12-21: a single binary with Bun 1.5 (D-141)

Bun 1.5.0 added an ahead-of-time compiler (`bun compile`, the same as `bun build --compile --aot`, experimental) that takes Next's standalone server. Option 4 no longer needs Tauri or a rewrite: `pnpm --filter web compile:bun` (`apps/web/scripts/compile-bun.ts`) produces one executable.

### How it is built

1. `next build --webpack` with `NEXUX_BUILD_TARGET=native` (standalone output, as for the Tauri sidecar).
2. The standalone tree, `.next/static`, `public` and `packages/db/prisma/migrations` are copied to a temporary folder, which is deleted afterwards: an executable that still read the build tree would pass here and fail on another machine.
3. `Bun.build` with `compile: { aot: true, assets: [...] }`: `public`, the migrations and `.next` less the `*.nft.json` traces (read only by `next build`, ~30 MB) and the server chunks already compiled in (~17 MB). The `*manifest.js` chunks stay as files: Next reads them off disk and evaluates them in a `vm` context, and without the client reference manifests every page fails with "The manifests singleton was not initialized". An entry that defaults `DATABASE_URL` to `~/.nexux/nexux.db` (or `NEXUX_DATA_DIR`), `NEXUX_MIGRATIONS_DIR` to the embedded migrations, and `127.0.0.1:3030`, and every chunk under `.next/server` as an entrypoint.
4. A plugin resolves two native modules to shims, only in this build. Node, `next dev` and the Node sidecar keep the real modules.
5. Without function source (`compile.functionSource: false`): `fn.toString()` returns `[native code]`, which nothing in the server relies on, for 52 MB less.
6. Without `NODE_PATH`: pnpm's scripts point it at the workspace's whole store and Bun's resolver follows it, so the executable picked up modules the standalone copy had left out (443 MB instead of 401). Bun reads it at startup, so the script runs itself again without it.

The entry speaks `start.js`'s contract with the desktop shell (`PORT=0` binds the last port or a free one, `[nexux] listening on <port>`, `NEXUX_NATIVE` when `NEXUX_SHELL=native`, the bundle's own version and release flag), and falls back to its embedded migrations when `NEXUX_MIGRATIONS_DIR` does not exist. It also runs `<executable> -e <code> [args]` as `node -e` would: `lib/nexus-apps.ts` runs the clean-environment MCP launcher and the WhatsApp MCP server on `process.execPath`, which here is the executable, and an `--aot` executable has no Bun command line (`BUN_BE_BUN=1` fails: "doesn't include the Bun command line"). The code runs through `vm`, which `--aot` supports, and can only load what is compiled in (`node:child_process` is named in the entry for that).

| Module | Under Bun 1.5.0 | Shim |
|---|---|---|
| `better-sqlite3` | does not load ("not yet supported", oven-sh/bun#4290) | `packages/db/src/better-sqlite3-bun.ts` over `bun:sqlite` |
| `node-pty` | loads, but an interactive shell's output never reaches `onData` | `packages/terminal/src/node-pty-bun.ts` over `Bun.Terminal` |
| `@lancedb/lancedb` | works | — (its native module is downloaded on demand, below) |

The sqlite shim covers what `@prisma/adapter-better-sqlite3` and `migrate.ts` call (`prepare`/`bind`/`reader`/`columns`/`raw`/`safeIntegers`, `exec`, `pragma`, `transaction`), and turns on what better-sqlite3 compiles in and Bun's SQLite does not: `foreign_keys = ON` (Prisma's cascades depend on it), `busy_timeout` 5000 (or the `timeout` option) and `cache_size = -16000`. The pty shim covers what `terminal-server.ts` calls.

### Checked

On macOS arm64, the executable run with an empty environment and HOME: every migration applied, `/bots`, `/api/version`, `/api/projects` and the static chunks answered 200, a project created over the API was there after a restart, the terminal's websocket opened a shell that answered, and Telegram, Slack and the scheduler started. Tests: the shims' specs run under Bun (`better-sqlite3-bun.spec.ts`, `node-pty-bun.spec.ts`), and `packages/db`'s Prisma suites (client, migrate, vault) run under Bun on the shim; the sibling `*.test.ts` launch them from the normal suite and skip without Bun >= 1.5.0 (on `PATH` or `NEXUX_BUN`).

### In the desktop app

`pnpm tauri:build --bun` (apps/native) merges `src-tauri/tauri.bun.conf.json`: `build:sidecar --bun` compiles the executable into `binaries/nexus-server-<triple>` and writes the loading placeholder, and the bundle ships `nexus-server` with no `sidecar/` resources. `lib.rs` launches `nexus-server` with no arguments when it sits next to the app's executable, and Node with `sidecar/start.js` otherwise, so one shell runs both bundles. The default local build is still Node. Releases build macOS and Linux with `--bun` (`release-native.yml` installs Bun 1.5.0, pinned, and starts the compiled server on an empty data folder before the draft can be published); Windows stays on Node.

Checked on macOS arm64: the `.app` is 337 MB (the installed Node one is 917 MB: 108 MB of Node, 805 MB of `sidecar/`); 225 MB once sharp and LanceDB's native module came out, and it still launched `nexus-server` and reported LanceDB as missing. The window opened on the server ~250 ms after spawn, on the port of the previous launch; `/api/version` answered `native: true`; terminal server, Telegram, Slack and scheduler started; the server uses ~185 MB of memory. The WhatsApp MCP server, run as `hostMcpServer` runs it, through the bundle's `nexus-server -e`, answered `initialize` and `tools/list` in 0.11 s without starting a second server. A bundle built the default way with the new `lib.rs` (Node and `sidecar/` from the installed 0.5.42) still launched Node with `start.js`.

### Optimizations tried (compiler docs: /docs/compiler/executables, /docs/compiler/size)

Each built from the same `next build` and measured three times from a migrated database (macOS arm64): time until `[nexux] listening`, first `/bots`, memory after it.

| Variant | Size | Listening | First `/bots` | Memory |
|---|---|---|---|---|
| `--aot` | 401 MB | ~92 ms | ~58 ms | 147 MB |
| `--aot`, `functionSource: false` (adopted) | 349 MB | ~99 ms | ~55 ms | 147 MB |
| the same without sharp/libvips and LanceDB's native module (adopted) | 231 MB | | | |
| `--aot`, `minify: true` | 401 MB | ~88 ms | ~68 ms | 148 MB |
| `--no-aot` (JIT), with or without `--bytecode` | does not build | | | |

The first run of each new executable took 3–4 s: macOS checking a file it has not seen, not the server. `--bytecode` feeds the JIT, so it does nothing for an `--aot` executable; `--no-aot` would bring it, `BUN_BE_BUN` and cross-compiling back, but the bundler then wants every `require` resolved (Next names a dozen modules only `next dev` loads, which `--aot` leaves alone) and, once those are external, refuses `.next/static` because two assets flatten to one name (`naming.asset` with `[dir]` does not change it). Not tried: `--trim` (Next's manifests run through `node:vm`, a `runtime-code` blocker, and a removed feature throws `ERR_FEATURE_REMOVED`), `--trim-locales` (no effect on macOS) and `--aot-order` (records on Linux only).

### LanceDB on demand

LanceDB's native module (~98 MB of the executable) only serves the semantic index, so the executable leaves it out and Settings downloads it when someone wants it. The compile script reads this platform's package (`@lancedb/lancedb-darwin-arm64`, `-linux-x64-gnu`…), its version and its sha512 integrity out of `pnpm-lock.yaml`, resolves the package to a loader that `process.dlopen`s a file in the data folder, and the entry describes it in `NEXUX_LANCEDB_NATIVE` (`<dataDir>/modules/lancedb-<platform>-<version>/lancedb.<platform>.node`). `packages/embeddings/src/lance-native.ts` downloads the registry's tarball (~40 MB), refuses it unless it matches the pinned integrity, takes the `.node` out of it and renames it into place, so a half-written file is never taken for an installed one. `/api/embeddings/health` reports `lance: bundled | installed | missing`; Settings → Semantic search and a project's search setup offer the download (`POST /api/embeddings/install-lance`, progress as NDJSON). Until then indexing and search answer 503 with what to do, as for a stopped Ollama, and the rest of the app is unaffected. `loadLance()` checks for the file before importing LanceDB: a bundle keeps a module whose first evaluation threw, so importing it early would leave LanceDB broken until a restart. Node builds and dev carry LanceDB in `node_modules` and never set the variable.

Checked in one process of the executable: health `missing`, indexing 503, the download (2.3 s, the `.node` byte-identical to the one in `node_modules`), health `installed`, then a project's features indexed into LanceDB and searched, without a restart. Ollama was a stand-in answering `/api/tags` and `/api/embeddings`.

That check also found indexing broken in every production build, Node releases included: `deps.ts` loaded `@nexux/db` with `require()`, and in the webpack build `@nexux/db` is an async module, whose `require()` returns a promise, so every index failed with "reading 'project'" of undefined. It now uses `import()`.

### Limits

- `bun compile` is experimental, and Bun 1.5.0 was released 2026-12-18, under the month D-132 asks of dependencies; Bun is the compiler, pinned in CI, and releases use it anyway (D-141).
- The executable is ~231 MB: Bun's runtime, the compiled server and `.next/static` (~10 MB). sharp and libvips (~20 MB) are left out: they only serve `/_next/image`, which the native build turns off (`images.unoptimized`), and the one `next/image` is an SVG, which Next serves as it is. The compile script resolves `sharp` to a module that throws, which Next's `try { require('sharp') }` takes as sharp not being installed. The trimmed executable was checked against the full one: the same status on all 91 static routes (`GET` for pages and read-only APIs, `OPTIONS` for the rest, which loads a route's module without running it), a project created and opened, kept across a restart on the same port, and a shell in the terminal.
- Pausing the terminal does not stop the shell: `Bun.Terminal` cannot stop reading, so output is held in memory until it resumes.
- No Windows: there is no `Bun.Terminal` there.
- `--aot` does not cross-compile ("`bun compile` only builds for the platform it runs on"): each target (macOS arm64 and x64, Linux) needs a build on that platform.
- Scripts run with `-e` load only modules compiled into the executable; a script that needs another builtin has to be named in the entry.
- Next logs "Failed to install `Date` class extension" at start; harmless while `cacheComponents` is off.

### Still pending

- Signing and notarizing `nexus-server` with the hardened runtime, once releases are signed (CI signs nothing today): whether an `--aot` executable needs JIT entitlements is not documented.
- The downloaded LanceDB module is signed by its publisher, not by us: a hardened-runtime `nexus-server` will need `com.apple.security.cs.disable-library-validation` to load it, as the Node binary releases ship already has.
- Run the remaining suites (`apps/web`, `packages/terminal`'s server) under Bun.
