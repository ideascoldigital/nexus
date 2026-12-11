import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  accountBotIds,
  addressOf,
  botMayUseAccount,
  buildMimeMessage,
  buildRawMessage,
  encodeHeader,
  mimeTypeFor,
  findAttachment,
  GOOGLE_SCOPES,
  googleAuthUrl,
  grantedApps,
  htmlToText,
  looksLikeClientId,
  messageText,
  missingScopes,
  parseApps,
  pkcePair,
  readable,
  replySubject,
  scopesFor,
  summarize,
  type GmailMessage,
} from "./gmail";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

test("PKCE: the challenge is the verifier's SHA-256", () => {
  const { verifier, challenge } = pkcePair();
  assert.equal(challenge, createHash("sha256").update(verifier).digest("base64url"));
  assert.ok(verifier.length >= 43);
});

test("the consent URL asks for offline access, Gmail read + compose, with PKCE", () => {
  const url = new URL(googleAuthUrl({ clientId: "1-a.apps.googleusercontent.com", redirectUri: "http://localhost:3100/api/google/oauth/callback", state: "s", challenge: "c", loginHint: "me@x.com" }));
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("login_hint"), "me@x.com");
  assert.match(url.searchParams.get("scope")!, /gmail\.readonly/);
  assert.match(url.searchParams.get("scope")!, /gmail\.compose/);
});

test("unticked scopes are noticed", () => {
  assert.deepEqual(missingScopes("openid email https://www.googleapis.com/auth/gmail.readonly"), [
    "https://www.googleapis.com/auth/gmail.compose",
  ]);
  assert.deepEqual(missingScopes(null).length, 2);
  assert.equal(looksLikeClientId("123-abc.apps.googleusercontent.com"), true);
  assert.equal(looksLikeClientId("nope"), false);
});

test("Calendar is asked for on its own, and incrementally keeps what was granted", () => {
  const url = new URL(googleAuthUrl({ clientId: "1-a.apps.googleusercontent.com", redirectUri: "http://localhost/cb", state: "s", challenge: "c", apps: ["calendar"] }));
  const scope = url.searchParams.get("scope")!;
  assert.match(scope, /calendar\.events/);
  assert.match(scope, /calendar\.readonly/);
  assert.doesNotMatch(scope, /gmail/, "only what this connection is for");
  assert.match(scope, /\bemail\b/, "always who the account is");
  assert.equal(url.searchParams.get("include_granted_scopes"), "true");
});

test("which apps a token covers is read off its scopes", () => {
  const gmailOnly = "openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose";
  assert.deepEqual(grantedApps(gmailOnly), ["gmail"]);
  const both = `${gmailOnly} https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly`;
  assert.deepEqual(grantedApps(both), ["gmail", "calendar"]);
  assert.deepEqual(grantedApps(`${gmailOnly} https://www.googleapis.com/auth/calendar.events`), ["gmail"], "half of Calendar is not Calendar");
  assert.deepEqual(grantedApps(null), []);
  assert.deepEqual(missingScopes(gmailOnly, ["calendar"]).length, 2);
  assert.deepEqual(missingScopes(both, ["gmail", "calendar"]), []);
});

test("apps from the browser: known names only, Gmail when none", () => {
  assert.deepEqual(parseApps(["calendar", "calendar", "drive", "photos"]), ["calendar", "drive"]);
  assert.deepEqual(parseApps(undefined), ["gmail"]);
  assert.deepEqual(parseApps("calendar"), ["gmail"]);
  assert.deepEqual(scopesFor(["gmail"]), GOOGLE_SCOPES);
});

test("a message is RFC 2822, UTF-8, and no header can be injected", () => {
  const raw = buildRawMessage({
    from: "Cristhian <me@x.com>",
    to: "ana@x.com",
    cc: "",
    bcc: "b@x.com",
    subject: "Bienvenido a Simplifybot\r\nBcc: evil@x.com",
    body: "Hola Ana,\n\n¿Cómo vas?",
    inReplyTo: "<m1@mail>",
  });
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const [head, body] = text.split("\r\n\r\n");
  assert.match(head!, /^From: Cristhian <me@x\.com>$/m);
  assert.doesNotMatch(head!, /^Cc:/m);
  assert.match(head!, /^Bcc: b@x\.com$/m);
  assert.equal(head!.match(/^Bcc:/gm)!.length, 1);
  assert.match(head!, /^In-Reply-To: <m1@mail>$/m);
  assert.match(head!, /^References: <m1@mail>$/m);
  assert.equal(Buffer.from(body!.replace(/\r\n/g, ""), "base64").toString("utf8"), "Hola Ana,\r\n\r\n¿Cómo vas?");
  assert.equal(encodeHeader("Plain"), "Plain");
  assert.match(encodeHeader("¿Qué tal?"), /^=\?UTF-8\?B\?/);
});

test("with files it is multipart/mixed: the text first, then each file in base64 under its name", () => {
  const pdf = Buffer.from("%PDF-1.4 factura");
  const mime = buildMimeMessage(
    {
      from: "me@x.com",
      to: "ana@x.com",
      subject: "Factura",
      body: "Adjunto la factura.",
      attachments: [
        { filename: "factura.pdf", data: pdf },
        { filename: "Cotización \"final\".xlsx", mimeType: "application/vnd.ms-excel; x=1\r\nBcc: evil@x.com", data: Buffer.from("xls") },
      ],
    },
    "BOUND",
  );
  assert.match(mime, /^Content-Type: multipart\/mixed; boundary="BOUND"$/m);
  const parts = mime.split("--BOUND");
  assert.equal(parts.length, 5); // preamble, text, two files, closing "--"
  assert.match(parts[1]!, /Content-Type: text\/plain; charset="UTF-8"/);
  assert.match(parts[2]!, /^Content-Type: application\/pdf; name="factura\.pdf"$/m);
  assert.match(parts[2]!, /^Content-Disposition: attachment; filename="factura\.pdf"$/m);
  assert.equal(Buffer.from(parts[2]!.split("\r\n\r\n")[1]!.replace(/\r\n/g, ""), "base64").toString(), "%PDF-1.4 factura");
  // A non-ASCII name is encoded, quotes can't break out, and the type can't inject a header.
  assert.match(parts[3]!, /filename\*=UTF-8''Cotizaci%C3%B3n%20_final_\.xlsx/);
  assert.match(parts[3]!, /^Content-Type: application\/vnd\.ms-excel; name="=\?UTF-8\?B\?/m);
  assert.doesNotMatch(mime, /^Bcc:/m);
  assert.equal(parts[4], "--\r\n");
});

test("an attachment's type comes from its extension", () => {
  assert.equal(mimeTypeFor("Factura.PDF"), "application/pdf");
  assert.equal(mimeTypeFor("foto.jpeg"), "image/jpeg");
  assert.equal(mimeTypeFor("informe.docx"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(mimeTypeFor("sin-extension"), "application/octet-stream");
});

test("reply subjects and addresses", () => {
  assert.equal(replySubject("Hola"), "Re: Hola");
  assert.equal(replySubject("RE: Hola"), "RE: Hola");
  assert.equal(addressOf("Ana Pérez <Ana@X.com>"), "ana@x.com");
  assert.equal(addressOf(" ana@x.com "), "ana@x.com");
  assert.equal(addressOf(undefined), "");
});

test("reading: text/plain first, HTML as text otherwise, attachments listed", () => {
  const msg: GmailMessage = {
    id: "m1",
    threadId: "t1",
    labelIds: ["INBOX", "UNREAD"],
    snippet: "Hola",
    internalDate: "1700000000000",
    payload: {
      mimeType: "multipart/mixed",
      headers: [
        { name: "From", value: "Ana <ana@x.com>" },
        { name: "Subject", value: "Pregunta" },
        { name: "Message-ID", value: "<m1@mail>" },
      ],
      parts: [
        { mimeType: "multipart/alternative", parts: [
          { mimeType: "text/plain", body: { data: b64("Hola, una pregunta") } },
          { mimeType: "text/html", body: { data: b64("<p>Hola</p>") } },
        ] },
        { mimeType: "application/pdf", filename: "factura.pdf", body: { size: 1200, attachmentId: "a" } },
      ],
    },
  };
  assert.equal(messageText(msg), "Hola, una pregunta");
  const s = summarize(msg);
  assert.equal(s.unread, true);
  assert.equal(s.date, new Date(1700000000000).toISOString());
  const r = readable(msg, 4);
  assert.equal(r.messageId, "<m1@mail>");
  assert.equal(r.body, "Hola\n…[cut at 4 characters]");
  assert.deepEqual(r.attachments, [{ filename: "factura.pdf", mimeType: "application/pdf", size: 1200 }]);

  const htmlOnly: GmailMessage = { id: "m2", threadId: "t2", payload: { mimeType: "text/html", body: { data: b64("<style>x{}</style><p>Hola&nbsp;Ana</p><br>Chao") } } };
  assert.equal(messageText(htmlOnly), "Hola Ana\n\nChao");
  assert.equal(htmlToText("<b>a</b> &amp; b"), "a & b");
});

test("an attachment is found by its file name, or alone", () => {
  const part = (filename: string, extra: Record<string, unknown> = {}) => ({ mimeType: "application/pdf", filename, body: { size: 10, attachmentId: `id-${filename}`, ...extra } });
  const msg = (...parts: ReturnType<typeof part>[]): GmailMessage => ({
    id: "m",
    threadId: "t",
    payload: { mimeType: "multipart/mixed", parts: [{ mimeType: "text/plain", body: { data: b64("hola") } }, ...parts] },
  });
  assert.equal(findAttachment(msg(), "x.pdf"), "This email has no attachments.");
  const one = findAttachment(msg(part("Factura.pdf")));
  assert.equal(typeof one !== "string" && one.attachmentId, "id-Factura.pdf");
  const two = msg(part("Factura.pdf"), part("logo.png", { data: "aGk" }));
  assert.match(findAttachment(two) as string, /Say which.*Factura\.pdf, logo\.png/);
  assert.equal((findAttachment(two, "factura.PDF") as { filename: string }).filename, "Factura.pdf");
  assert.equal((findAttachment(two, "logo.png") as { data?: string }).data, "aGk");
  assert.match(findAttachment(two, "otro.pdf") as string, /No attachment named "otro\.pdf"/);
});

test("bot access: none listed means every bot", () => {
  assert.equal(botMayUseAccount({ email: "a" }, "b1"), true);
  assert.equal(botMayUseAccount({ botIds: [] }, "b1"), true);
  assert.equal(botMayUseAccount({ botIds: ["b2"] }, "b1"), false);
  assert.deepEqual(accountBotIds({ botIds: ["b1", 3] }), ["b1"]);
  assert.equal(accountBotIds(null), null);
});
