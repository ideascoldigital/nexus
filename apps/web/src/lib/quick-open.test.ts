import { strict as assert } from "node:assert";
import { test } from "node:test";

import { parseQuickQuery, pushRecent, rankFiles, scorePath } from "./quick-open";

const FILES = [
  "apps/web/src/components/bots/bots-view.tsx",
  "apps/web/src/components/bots/bot-chat.tsx",
  "apps/web/src/components/bots/bot-panel.tsx",
  "apps/web/src/lib/bot-layout.ts",
  "apps/web/src/components/layout/command-palette.tsx",
  "packages/sandbox/src/bot.ts",
  "README.md",
];
const top = (q: string, n = 1) => rankFiles([{ repo: "nexus", files: FILES }], q, n).map((h) => h.path);

test("letters in order find a file, and letters out of order do not", () => {
  assert.ok(scorePath("apps/web/src/components/bots/bots-view.tsx", "btvw"));
  assert.equal(scorePath("README.md", "dmr"), null);
});

test("a file's own name beats the same letters spread over its folders", () => {
  assert.deepEqual(top("botsview"), ["apps/web/src/components/bots/bots-view.tsx"]);
  assert.deepEqual(top("bot.ts"), ["packages/sandbox/src/bot.ts"]);
  assert.deepEqual(top("palette"), ["apps/web/src/components/layout/command-palette.tsx"]);
});

test("the initials of a name find it", () => {
  assert.deepEqual(top("bc"), ["apps/web/src/components/bots/bot-chat.tsx"]);
  assert.deepEqual(top("cp"), ["apps/web/src/components/layout/command-palette.tsx"]);
});

test("the exact name, without its extension, comes first", () => {
  assert.deepEqual(top("readme"), ["README.md"]);
});

test("positions point at the matched letters, for highlighting", () => {
  const path = "packages/sandbox/src/bot.ts";
  const m = scorePath(path, "bot");
  assert.ok(m);
  assert.equal(m.positions.map((i) => path[i]).join(""), "bot");
  assert.equal(m.positions[0], path.lastIndexOf("/") + 1, "in the file's name, not a folder");
});

test("spaces in the query are ignored, and an empty query matches everything", () => {
  assert.deepEqual(top("bots view"), ["apps/web/src/components/bots/bots-view.tsx"]);
  assert.equal(rankFiles([{ repo: "nexus", files: FILES }], "", 100).length, FILES.length);
});

test("files from every repository are ranked together, and capped", () => {
  const hits = rankFiles(
    [
      { repo: "a", files: ["src/index.ts"] },
      { repo: "b", files: ["lib/index.ts", "lib/other.ts"] },
    ],
    "index",
    10,
  );
  assert.deepEqual(hits.map((h) => h.repo).sort(), ["a", "b"]);
  assert.equal(rankFiles([{ repo: "nexus", files: FILES }], "t", 2).length, 2);
});

test("a > asks for commands", () => {
  assert.deepEqual(parseQuickQuery(">  terminal "), { mode: "commands", query: "terminal" });
  assert.deepEqual(parseQuickQuery(" bots "), { mode: "files", query: "bots" });
});

test("a file opened again moves to the front of the recent list, once", () => {
  let list = pushRecent([], { repo: "a", path: "x.ts" });
  list = pushRecent(list, { repo: "a", path: "y.ts" });
  list = pushRecent(list, { repo: "a", path: "x.ts" });
  assert.deepEqual(list, [
    { repo: "a", path: "x.ts" },
    { repo: "a", path: "y.ts" },
  ]);
  for (let i = 0; i < 30; i++) list = pushRecent(list, { repo: "a", path: `${i}.ts` });
  assert.equal(list.length, 20);
});
