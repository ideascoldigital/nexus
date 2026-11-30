import assert from "node:assert/strict";
import { test } from "node:test";

import { grantedApps, scopesFor } from "@/lib/gmail";
import {
  buildQuery,
  DriveInputError,
  downloadPlan,
  fileIdOf,
  quote,
  readPlan,
  safeFileName,
  sliceText,
  summarizeFile,
} from "@/lib/google-drive";

const DRIVE = "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file";

test("Drive is its own app on the Google account: read everything, create new — no full drive scope", () => {
  assert.deepEqual(grantedApps(`openid email ${DRIVE}`), ["drive"]);
  assert.deepEqual(grantedApps("openid email https://www.googleapis.com/auth/drive.readonly"), [], "both scopes or none");
  assert.ok(!scopesFor(["drive"]).includes("https://www.googleapis.com/auth/drive"), "never edit or delete what exists");
});

test("ids come from a bare id or any Drive/Docs link; anything else is refused", () => {
  const id = "1AbC_dEf-GhIjKlMnOp";
  assert.equal(fileIdOf(id), id);
  assert.equal(fileIdOf(`https://docs.google.com/document/d/${id}/edit?usp=sharing`), id);
  assert.equal(fileIdOf(`https://drive.google.com/open?id=${id}`), id);
  assert.equal(fileIdOf(`https://drive.google.com/drive/folders/${id}`), id);
  assert.throws(() => fileIdOf("x' or name contains 'a"), DriveInputError);
});

test("search queries quote what the bot typed, so it cannot break out of the string", () => {
  assert.equal(quote("it's a \\ path"), "'it\\'s a \\\\ path'");
  assert.equal(buildQuery({}), "trashed = false");
  const q = buildQuery({ text: "Q4 plan", kind: "spreadsheet", folderId: "1AbC_dEf-GhIjKlMnOp" });
  assert.match(q, /^trashed = false and \(name contains 'Q4 plan' or fullText contains 'Q4 plan'\) and \(mimeType = /);
  assert.match(q, /mimeType = 'application\/vnd\.google-apps\.spreadsheet'/);
  assert.match(q, /'1AbC_dEf-GhIjKlMnOp' in parents$/);
});

test("Google formats are exported to text; plain text is downloaded; the rest has no text", () => {
  assert.deepEqual(readPlan("application/vnd.google-apps.document"), { export: "text/plain" });
  assert.deepEqual(readPlan("application/vnd.google-apps.spreadsheet"), { export: "text/csv" });
  assert.deepEqual(readPlan("text/markdown"), { media: true });
  assert.deepEqual(readPlan("application/json"), { media: true });
  assert.equal(readPlan("application/pdf"), null);
  assert.equal(readPlan("application/vnd.google-apps.folder"), null);

  assert.deepEqual(downloadPlan("application/vnd.google-apps.document"), {
    export: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ext: ".docx",
  });
  assert.deepEqual(downloadPlan("application/pdf"), { media: true });
  assert.equal(downloadPlan("application/vnd.google-apps.form"), null);
});

test("long text comes in slices with where the next one starts", () => {
  const text = "a".repeat(25);
  assert.deepEqual(sliceText(text, 0, 10), { text: "a".repeat(10), next: 10, total: 25 });
  assert.deepEqual(sliceText(text, 20, 10), { text: "a".repeat(5), next: null, total: 25 });
});

test("a file as a bot sees it, and a name safe to save it under", () => {
  const f = summarizeFile({
    id: "f1",
    name: "PRD",
    mimeType: "application/vnd.google-apps.document",
    modifiedTime: "2026-11-30T10:00:00Z",
    webViewLink: "https://docs.google.com/document/d/f1/edit",
    owners: [{ emailAddress: "me@x.com" }],
  });
  assert.equal(f.kind, "document");
  assert.equal(f.owner, "me@x.com");
  assert.equal(f.readable, true);
  assert.equal(summarizeFile({ id: "p", name: "scan.pdf", mimeType: "application/pdf", size: "2048" }).size, 2048);
  assert.equal(safeFileName("../../etc/passwd"), "-..-etc-passwd");
  assert.equal(safeFileName("Plan Q4", ".docx"), "Plan Q4.docx");
  assert.equal(safeFileName("Plan.DOCX", ".docx"), "Plan.DOCX");
});
