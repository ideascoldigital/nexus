import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { collectLocalImages, contentTypeFor, fileOpenerCommand, findOutboxRefs, freeFilePath, localImagePath, openableBotFile, outboxName, previewKind, rewriteOutboxRefs } from "./bot-files";

test("outbox references: names inside the outbox only, no traversal", () => {
  assert.equal(outboxName("outbox://slide-1.png"), "slide-1.png");
  assert.equal(outboxName("outbox://Informe%20final.pdf"), "Informe final.pdf");
  assert.equal(outboxName("/home/bot/outbox/carrusel_es_1.png"), "carrusel_es_1.png");
  assert.equal(outboxName("file:///home/bot/outbox/a.svg"), "a.svg");
  assert.equal(outboxName("outbox://../etc/passwd"), null);
  assert.equal(outboxName("outbox://sub/dir.png"), null);
  assert.equal(outboxName("outbox://.hidden"), null);
  assert.equal(outboxName("/home/bot/work/a.png"), null);
  assert.equal(outboxName("https://example.com/a.png"), null);
});

test("refs are found in images and links, deduped", () => {
  const text = [
    "Aquí están:",
    "![Portada](outbox://slide-1.png)",
    "![Portada otra vez](outbox://slide-1.png)",
    '[El PDF](</home/bot/outbox/deck.pdf> "titulo")',
    "[web](https://example.com) y http://localhost:8765/x.png",
  ].join("\n");
  assert.deepEqual(findOutboxRefs(text), [
    { url: "outbox://slide-1.png", name: "slide-1.png" },
    { url: "/home/bot/outbox/deck.pdf", name: "deck.pdf" },
  ]);
});

test("refs are rewritten to Nexus URLs, or marked missing", () => {
  const done = new Map<string, string | null>([
    ["outbox://a.png", "/api/bots/b1/files/r1/a.png"],
    ["outbox://gone.png", null],
  ]);
  assert.equal(
    rewriteOutboxRefs("![A](outbox://a.png) ![B](outbox://gone.png) [x](https://e.com)", done),
    "![A](/api/bots/b1/files/r1/a.png) ![B](#missing-file) [x](https://e.com)",
  );
});

test("content types: images and documents known, html never served as html", () => {
  assert.equal(contentTypeFor("a.PNG"), "image/png");
  assert.equal(contentTypeFor("a.svg"), "image/svg+xml");
  assert.equal(contentTypeFor("a.pdf"), "application/pdf");
  assert.match(contentTypeFor("page.html"), /^text\/plain/);
  assert.equal(contentTypeFor("blob.bin"), "application/octet-stream");
});

test("a bot's file: what the chat shows, and what the system may open", () => {
  assert.equal(previewKind("AUDIT.md"), "markdown");
  assert.equal(previewKind("datos.csv"), "text");
  assert.equal(previewKind("slide.PNG"), "image");
  assert.equal(previewKind("informe.pdf"), "none");
  for (const ok of ["informe.pdf", "AUDIT.md", "plan.xlsx", "foto.jpg"]) assert.equal(openableBotFile(ok), true, ok);
  for (const no of ["run.command", "x.sh", "setup.exe", "page.html", "a.svg", "Makefile"]) assert.equal(openableBotFile(no), false, no);
});

test("saving never overwrites: AUDIT.md, then AUDIT (1).md", () => {
  const taken = new Set(["/d/AUDIT.md", "/d/AUDIT (1).md"]);
  assert.equal(freeFilePath("/d", "AUDIT.md", (p) => taken.has(p)), "/d/AUDIT (2).md");
  assert.equal(freeFilePath("/d", "nuevo.pdf", (p) => taken.has(p)), "/d/nuevo.pdf");
});

test("open or show in folder, per platform, the path as one argument", () => {
  assert.deepEqual(fileOpenerCommand("darwin", "/u/Downloads/a b.pdf", false), ["open", "/u/Downloads/a b.pdf"]);
  assert.deepEqual(fileOpenerCommand("darwin", "/u/Downloads/a.pdf", true), ["open", "-R", "/u/Downloads/a.pdf"]);
  assert.deepEqual(fileOpenerCommand("win32", "C:\\U\\a.pdf", true), ["explorer.exe", "/select,C:\\U\\a.pdf"]);
  assert.deepEqual(fileOpenerCommand("linux", "/home/u/Downloads/a.pdf", true), ["xdg-open", "/home/u/Downloads"]);
});

test("images named by their path on this computer are copied and the reply points at the copy", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "nexux-img-"));
  const dir = path.join(home, "store");
  fs.mkdirSync(path.join(home, "shots"));
  const abs = path.join(home, "shots", "av 0.png");
  fs.writeFileSync(abs, "png");
  try {
    assert.equal(localImagePath("~/shots/x.png", home), path.join(home, "shots", "x.png"));
    assert.equal(localImagePath("file:///Users/me/a.jpg", home), "/Users/me/a.jpg");
    assert.equal(localImagePath("/Users/me/notes.md", home), null);
    assert.equal(localImagePath("https://x.co/a.png", home), null);
    assert.equal(localImagePath("/api/bots/b/files/r/a.png", home), null);
    const text = `Listo.\n\n![Avisos](<${abs}>)\n![Gone](/private/tmp/nope-${Date.now()}.png)\n![web](https://x.co/a.png)`;
    const out = collectLocalImages({ botId: "b1", runId: "r1", text, home, dir });
    assert.ok(out.includes("![Avisos](/api/bots/b1/files/r1/av%200.png)"), out);
    assert.ok(out.includes("![Gone](#missing-file)"));
    assert.ok(out.includes("![web](https://x.co/a.png)"));
    assert.equal(fs.readFileSync(path.join(dir, "av 0.png"), "utf8"), "png");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
