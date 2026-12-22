// `bun test --preload`: resolve better-sqlite3 to the bun:sqlite shim, as
// apps/web/scripts/compile-bun.ts does for the executable.
import path from "node:path";

const shim = path.join(__dirname, "better-sqlite3-bun.ts");

(globalThis as unknown as { Bun: { plugin(p: object): void } }).Bun.plugin({
  name: "better-sqlite3-on-bun-sqlite",
  setup(build: { onResolve(o: { filter: RegExp }, cb: () => { path: string }): void }) {
    build.onResolve({ filter: /^better-sqlite3$/ }, () => ({ path: shim }));
  },
});
