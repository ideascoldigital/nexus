import assert from "node:assert/strict";
import test from "node:test";

import {
  botMayUse,
  cardLabel,
  hostMatches,
  itemFromInput,
  luhnOk,
  normalizeHost,
  resolveSecretRefs,
  secretRefs,
  toPublicItem,
  vaultCreateSchema,
} from "./vault-items";

test("websites normalize to a bare host", () => {
  assert.equal(normalizeHost("https://www.Facebook.com/login?x=1"), "facebook.com");
  assert.equal(normalizeHost("business.facebook.com"), "business.facebook.com");
  assert.equal(normalizeHost("not a site"), "");
  assert.equal(normalizeHost(""), "");
});

test("a machine on the user's network is a website too, with its port", () => {
  assert.equal(normalizeHost("https://192.168.0.139:8006"), "192.168.0.139:8006");
  assert.equal(normalizeHost("192.168.0.139:8006/#v1:0:18"), "192.168.0.139:8006");
  assert.equal(normalizeHost("10.0.0.5"), "10.0.0.5");
  assert.equal(normalizeHost("nas.local:5001"), "nas.local:5001");
  assert.equal(normalizeHost("http://[::1]:8080"), "[::1]:8080");
  assert.equal(normalizeHost("https://facebook.com:443"), "facebook.com");
});

test("a site saved with a port matches that port only, an IP only itself", () => {
  const sites = ["192.168.0.139:8006"];
  assert.equal(hostMatches(sites, "https://192.168.0.139:8006/#v1:0:18"), true);
  assert.equal(hostMatches(sites, "https://192.168.0.139/"), false);
  assert.equal(hostMatches(sites, "https://192.168.0.139:8007/"), false);
  assert.equal(hostMatches(["192.168.0.139"], "http://192.168.0.139:3000/"), true);
  assert.equal(hostMatches(["router.lan:8443"], "https://router.lan:8443/login"), true);
  assert.equal(hostMatches(["example.com:80"], "http://example.com/"), true);
});

test("a login's fields only go to its own sites", () => {
  const sites = ["facebook.com"];
  assert.equal(hostMatches(sites, "https://www.facebook.com/login"), true);
  assert.equal(hostMatches(sites, "https://business.facebook.com/"), true);
  assert.equal(hostMatches(sites, "https://facebook.com.evil.example/"), false);
  assert.equal(hostMatches(sites, "https://notfacebook.com/"), false);
  assert.equal(hostMatches(sites, "garbage"), false);
});

test("cards: Luhn, brand and the label the list shows", () => {
  assert.equal(luhnOk("4242 4242 4242 4242"), true);
  assert.equal(luhnOk("4242 4242 4242 4241"), false);
  assert.equal(cardLabel("4242424242424242"), "Visa •••• 4242");
  assert.equal(cardLabel("5555 5555 5555 4444"), "Mastercard •••• 4444");
  assert.equal(cardLabel("378282246310005"), "Amex •••• 0005");
});

test("each type validates and becomes a row; the public view never carries the secret", () => {
  const login = vaultCreateSchema.parse({ type: "login", websites: ["https://www.facebook.com"], username: "me@example.com", secret: { password: "hunter2" } });
  const row = itemFromInput(login);
  assert.ok(row.ok);
  assert.equal(row.row.name, "facebook.com (me@example.com)");
  assert.deepEqual(row.row.websites, ["facebook.com"]);

  const pub = toPublicItem({ ...row.row, id: "v1", lastUsedAt: null, createdAt: new Date(0), updatedAt: new Date(0) });
  assert.deepEqual(pub.filled, ["password"]);
  assert.equal(JSON.stringify(pub).includes("hunter2"), false);
  assert.equal(pub.botIds, null);

  const card = itemFromInput(
    vaultCreateSchema.parse({ type: "card", secret: { number: "4242 4242 4242 4242", expiry: "12/29", cvc: "123", holder: "Alex Doe" } }),
  );
  assert.ok(card.ok && card.row.label === "Visa •••• 4242" && (card.row.secret as { number: string }).number === "4242424242424242");

  assert.equal(vaultCreateSchema.safeParse({ type: "secret", name: "bad name", secret: { value: "x" } }).success, false);
  assert.equal(vaultCreateSchema.safeParse({ type: "card", secret: { number: "1234", expiry: "13/29", cvc: "1", holder: "" } }).success, false);
  const emptyContact = itemFromInput(vaultCreateSchema.parse({ type: "contact", name: "Office", secret: { email: " " } }));
  assert.equal(emptyContact.ok, false);
});

test("bot access: empty means every bot", () => {
  assert.equal(botMayUse({ botIds: null }, "b1"), true);
  assert.equal(botMayUse({ botIds: [] }, "b1"), true);
  assert.equal(botMayUse({ botIds: ["b2"] }, "b1"), false);
  assert.equal(botMayUse({ botIds: ["b1"] }, "b1"), true);
});

test("{{secret:name}} resolves in any string; a server missing one is dropped, not started with the placeholder", () => {
  const servers = {
    mongodb: { command: "npx", args: ["-y", "mongodb-mcp-server", "--readOnly"], env: { MDB_MCP_CONNECTION_STRING: "{{secret:mongo-readonly}}" } },
    api: { type: "http", url: "https://mcp.example.com", headers: { Authorization: "Bearer {{ secret:api-token }}" } },
    plain: { command: "npx", args: ["-y", "x"] },
  };
  assert.deepEqual(secretRefs(servers).sort(), ["api-token", "mongo-readonly"]);
  const vault: Record<string, string> = { "mongo-readonly": "mongodb+srv://u:p@c/" };
  const r = resolveSecretRefs(servers, (n) => vault[n] ?? null);
  assert.deepEqual(Object.keys(r.servers), ["mongodb", "plain"]);
  assert.equal((r.servers.mongodb as { env: Record<string, string> }).env.MDB_MCP_CONNECTION_STRING, "mongodb+srv://u:p@c/");
  assert.deepEqual(r.missing, [{ server: "api", secret: "api-token" }]);
});

test("two accounts on one site get two names, and a clash gets a number instead of an error", async () => {
  const { loginName, uniqueName, isDerivedLoginName } = await import("./vault-items");
  const gmail = (username?: string) =>
    itemFromInput(vaultCreateSchema.parse({ type: "login", websites: ["https://mail.google.com/mail/u/0/"], username, secret: { password: "x" } }));
  const a = gmail("ana@gmail.com");
  const b = gmail("bo@gmail.com");
  assert.ok(a.ok && b.ok);
  assert.equal(a.row.name, "mail.google.com (ana@gmail.com)");
  assert.equal(b.row.name, "mail.google.com (bo@gmail.com)");
  const bare = gmail();
  assert.ok(bare.ok && bare.row.name === "mail.google.com");
  assert.equal(loginName("x.com", "  "), "x.com");

  // vault_fill ignores case, so names that differ only in case are the same name.
  assert.equal(uniqueName("mail.google.com", []), "mail.google.com");
  assert.equal(uniqueName("mail.google.com", ["Mail.Google.com"]), "mail.google.com 2");
  assert.equal(uniqueName("mail.google.com", ["mail.google.com", "mail.google.com 2"]), "mail.google.com 3");

  // Names Nexus made — today's, the old bare-site ones, numbered ones — follow edits; typed ones stay.
  assert.ok(isDerivedLoginName("mail.google.com (ana@gmail.com)", "mail.google.com", "ana@gmail.com"));
  assert.ok(isDerivedLoginName("mail.google.com", "mail.google.com", "ana@gmail.com"));
  assert.ok(isDerivedLoginName("mail.google.com 2", "mail.google.com", null));
  assert.ok(!isDerivedLoginName("Work Gmail", "mail.google.com", "ana@gmail.com"));
  assert.ok(!isDerivedLoginName("mail.google.com 2b", "mail.google.com", null));
  assert.ok(!isDerivedLoginName("mail.google.com", undefined, null));
});
