import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";

import { readMailAttachments, saveMailAttachment } from "./mail-attachments";

test("an attachment lands in its own private folder, under a safe name", async () => {
  const root = mkdtempSync(join(tmpdir(), "mail-att-"));
  const f = { name: "../Factura nov.pdf", mimeType: "application/pdf", base64: Buffer.from("%PDF").toString("base64"), size: 4 };
  const a = await saveMailAttachment(f, root);
  const b = await saveMailAttachment(f, root);
  assert.notEqual(a.saved, b.saved);
  assert.equal(dirname(dirname(a.saved)), root);
  assert.equal(basename(a.saved), "-Factura nov.pdf");
  assert.equal(readFileSync(a.saved, "utf8"), "%PDF");
  assert.equal(statSync(a.saved).mode & 0o777, 0o600);
  assert.deepEqual({ name: a.name, size: a.size, mimeType: a.mimeType }, { name: f.name, size: 4, mimeType: "application/pdf" });
});

test("the chat attaches files by full path: read as bytes, typed by name; anything else is refused", async () => {
  const home = mkdtempSync(join(tmpdir(), "mail-send-"));
  writeFileSync(join(home, "factura.pdf"), "%PDF");
  mkdirSync(join(home, "carpeta"));
  const ok = await readMailAttachments([join(home, "factura.pdf"), "~/factura.pdf"], home);
  assert.ok(Array.isArray(ok));
  assert.deepEqual(ok[0], { name: "factura.pdf", mimeType: "application/pdf", base64: Buffer.from("%PDF").toString("base64") });
  assert.equal(ok.length, 2);
  assert.deepEqual(await readMailAttachments(undefined, home), []);
  assert.match(String(await readMailAttachments(["factura.pdf"], home)), /not an absolute path/);
  assert.match(String(await readMailAttachments([join(home, "nope.pdf")], home)), /no file at/);
  assert.match(String(await readMailAttachments([join(home, "carpeta")], home)), /not a file/);
  assert.match(String(await readMailAttachments(Array(11).fill(join(home, "factura.pdf")), home)), /at most 10/);
});
