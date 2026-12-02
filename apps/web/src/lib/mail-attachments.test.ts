import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";

import { saveMailAttachment } from "./mail-attachments";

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
