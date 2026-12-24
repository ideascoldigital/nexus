import { strict as assert } from "node:assert";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";

import { checkAws, checkCivo, checkTailscale } from "./cloud";
import { signAwsForm } from "./sigv4";

const NOW = new Date("2026-09-27T12:00:00Z");

function stub(route: (url: string, init?: RequestInit) => { status: number; body?: string | object }) {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    const r = route(url, init);
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {}), { status: r.status });
  }) as typeof fetch;
  return { fetchFn, seen };
}

const line = (r: { checks: Array<{ label: string; ok: boolean | null; detail?: string }> }, prefix: string) =>
  r.checks.find((c) => c.label.startsWith(prefix));

// --- SigV4 ------------------------------------------------------------------

test("sigv4: the signature is AWS's documented construction", () => {
  // AWS's documentation example credentials — not a real key.
  const keys = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
  const body = "Action=GetCallerIdentity&Version=2011-06-15";
  const h = signAwsForm({ service: "sts", region: "us-east-1", host: "sts.amazonaws.com", body, now: NOW, ...keys });
  assert.equal(h["X-Amz-Date"], "20260927T120000Z");
  assert.match(h.Authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20260927\/us-east-1\/sts\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/);

  // Recompute independently from the spec, step by step.
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  const mac = (k: Buffer | string, s: string) => createHmac("sha256", k).update(s).digest();
  const canonical = `POST\n/\n\ncontent-type:application/x-www-form-urlencoded; charset=utf-8\nhost:sts.amazonaws.com\nx-amz-date:20260927T120000Z\n\ncontent-type;host;x-amz-date\n${sha(body)}`;
  const toSign = `AWS4-HMAC-SHA256\n20260927T120000Z\n20260927/us-east-1/sts/aws4_request\n${sha(canonical)}`;
  const key = mac(mac(mac(mac(`AWS4${keys.secretAccessKey}`, "20260927"), "us-east-1"), "sts"), "aws4_request");
  assert.ok(h.Authorization.endsWith(createHmac("sha256", key).update(toSign).digest("hex")));
  // The secret itself never appears in a header.
  assert.ok(!JSON.stringify(h).includes(keys.secretAccessKey));
});

// --- AWS --------------------------------------------------------------------

const STS_OK = "<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/nexux</Arn><Account>123456789012</Account></GetCallerIdentityResult></GetCallerIdentityResponse>";

test("aws: identity from STS, and EC2 allowed in the sandbox region", async () => {
  const s = stub((url) =>
    url.startsWith("https://sts.")
      ? { status: 200, body: STS_OK }
      : { status: 412, body: "<Response><Errors><Error><Code>DryRunOperation</Code></Error></Errors></Response>" },
  );
  const r = await checkAws({ accessKeyId: "AKIAX", secretAccessKey: "s" }, { region: "eu-west-1" }, { fetch: s.fetchFn, now: () => NOW });
  assert.equal(r.status, "ok");
  assert.equal(r.identity, "arn:aws:iam::123456789012:user/nexux");
  assert.equal(line(r, "use EC2 in eu-west-1")?.ok, true);
  assert.equal(s.seen[1].url, "https://ec2.eu-west-1.amazonaws.com/");
  // DryRun: the check never does anything to the account.
  assert.match(String(s.seen[1].init?.body), /DryRun=true/);
});

test("aws: valid keys without EC2 warn; bad keys fail with the reason", async () => {
  const noEc2 = stub((url) =>
    url.startsWith("https://sts.")
      ? { status: 200, body: STS_OK }
      : { status: 403, body: "<Response><Errors><Error><Code>UnauthorizedOperation</Code></Error></Errors></Response>" },
  );
  const r = await checkAws({ accessKeyId: "AKIAX", secretAccessKey: "s" }, {}, { fetch: noEc2.fetchFn, now: () => NOW });
  assert.equal(r.status, "warn");
  assert.equal(line(r, "use EC2 in us-east-1")?.ok, false);

  const bad = stub(() => ({ status: 403, body: "<ErrorResponse><Error><Code>InvalidClientTokenId</Code></Error></ErrorResponse>" }));
  const f = await checkAws({ accessKeyId: "AKIAX", secretAccessKey: "s" }, {}, { fetch: bad.fetchFn, now: () => NOW });
  assert.equal(f.status, "fail");
  assert.match(f.checks[0].detail ?? "", /key id or the secret is wrong/);
});

// --- Civo -------------------------------------------------------------------

test("civo: accepted, with quota headroom — and warns when there is none", async () => {
  const quota = (used: number) =>
    stub(() => ({ status: 200, body: { instance_count_limit: 16, instance_count_usage: used, cpu_core_limit: 32, cpu_core_usage: used * 2 } })).fetchFn;
  const ok = await checkCivo("civo-token", { fetch: quota(3), now: () => NOW });
  assert.equal(ok.status, "ok");
  assert.match(line(ok, "room for another instance")?.detail ?? "", /13 of 16/);
  const full = await checkCivo("civo-token", { fetch: quota(16), now: () => NOW });
  assert.equal(full.status, "warn");
  const rejected = await checkCivo("civo-token", { fetch: stub(() => ({ status: 401 })).fetchFn, now: () => NOW });
  assert.equal(rejected.status, "fail");
});

// --- Tailscale ------------------------------------------------------------------

test("tailscale: what can be checked is, and what cannot is said", async () => {
  const s = stub(() => ({ status: 200, body: { legacyPublicKey: "x" } }));
  const r = await checkTailscale({ authKey: "tskey-auth-abc-def" }, { fetch: s.fetchFn, now: () => NOW });
  // A deleted key looks exactly like this: never reported as working.
  assert.equal(r.status, "warn");
  assert.equal(r.unverified, true);
  assert.equal(line(r, "the key exists, reusable")?.ok, null);
  assert.match(line(r, "the key exists, reusable")?.detail ?? "", /API access token/);
  assert.equal(s.seen[0].url, "https://controlplane.tailscale.com/key?v=71");
  // The key is never sent anywhere.
  assert.ok(!JSON.stringify(s.seen).includes("tskey-auth-abc-def"));
});

test("tailscale: an API key saved as an auth key is named; a keyless one warns", async () => {
  const s = stub(() => ({ status: 200 }));
  const api = await checkTailscale({ authKey: "tskey-api-xyz" }, { fetch: s.fetchFn, now: () => NOW });
  assert.equal(api.status, "fail");
  assert.match(api.checks[0].detail ?? "", /API key/);
  const none = await checkTailscale({ loginServer: "https://vpn.example.com/" }, { fetch: s.fetchFn, now: () => NOW });
  assert.equal(none.status, "warn");
  assert.equal(s.seen.at(-1)?.url, "https://vpn.example.com/key?v=71");
});

test("tailscale: a key saved as `token` (older credentials) is found", async () => {
  const r = await checkTailscale({ token: "tskey-auth-legacy-1" }, { fetch: stub(() => ({ status: 200 })).fetchFn, now: () => NOW });
  assert.equal(r.status, "warn");
  assert.equal(r.checks[0].label, "looks like a Tailscale auth key");
});

// The auth key looked up through the admin API, when an API token is saved.
const KEY = "tskey-auth-kAbC123CNTRL-secretpart";
const API = "tskey-api-kXyZ789CNTRL-apisecret";
function tsApi(keyResponse: { status: number; body?: object }) {
  return stub((url) => (url.startsWith("https://api.tailscale.com/") ? keyResponse : { status: 200 }));
}

test("tailscale + API token: the key is looked up by its id, and only the API token is sent", async () => {
  const s = tsApi({
    status: 200,
    body: {
      id: "kAbC123CNTRL",
      expires: "2027-03-01T00:00:00Z",
      capabilities: { devices: { create: { reusable: true, ephemeral: true, preauthorized: true } } },
    },
  });
  const r = await checkTailscale({ authKey: KEY, apiToken: API }, { fetch: s.fetchFn, now: () => NOW });
  assert.equal(r.status, "ok");
  assert.equal(r.unverified, undefined);
  assert.equal(r.expiresAt, "2027-03-01T00:00:00Z");
  for (const label of ["the key exists", "reusable", "pre-authorized", "ephemeral"]) {
    assert.equal(line(r, label)?.ok, true, label);
  }
  const call = s.seen.find((c) => c.url.startsWith("https://api.tailscale.com/"))!;
  assert.equal(call.url, "https://api.tailscale.com/api/v2/tailnet/-/keys/kAbC123CNTRL");
  assert.equal((call.init?.headers as Record<string, string>).Authorization, `Bearer ${API}`);
  assert.ok(!JSON.stringify(s.seen).includes("secretpart"), "the auth key's secret never travels");
});

test("tailscale + API token: a key Tailscale does not have fails, naming why", async () => {
  const r = await checkTailscale({ authKey: KEY, apiToken: API }, { fetch: tsApi({ status: 404 }).fetchFn, now: () => NOW });
  assert.equal(r.status, "fail");
  assert.match(line(r, "the key exists")?.detail ?? "", /one-off key already used/);
});

test("tailscale + API token: revoked, invalid and expired keys fail", async () => {
  for (const body of [{ revoked: "2026-09-01T00:00:00Z" }, { invalid: true }, { expires: "2026-09-01T00:00:00Z" }]) {
    const r = await checkTailscale({ authKey: KEY, apiToken: API }, { fetch: tsApi({ status: 200, body }).fetchFn, now: () => NOW });
    assert.equal(r.status, "fail", JSON.stringify(body));
    assert.equal(line(r, "the key is valid")?.ok, false);
  }
});

test("tailscale + API token: a one-off, unapproved key works but warns", async () => {
  const body = { expires: "2027-03-01T00:00:00Z", capabilities: { devices: { create: { reusable: false, ephemeral: true, preauthorized: false } } } };
  const r = await checkTailscale({ authKey: KEY, apiToken: API }, { fetch: tsApi({ status: 200, body }).fetchFn, now: () => NOW });
  assert.equal(r.status, "warn");
  assert.equal(line(r, "reusable")?.ok, false);
  assert.equal(line(r, "pre-authorized")?.ok, false);
  assert.equal(line(r, "ephemeral")?.ok, true);
});

test("tailscale + API token: a rejected API token warns without condemning the key", async () => {
  const r = await checkTailscale({ authKey: KEY, apiToken: API }, { fetch: tsApi({ status: 401 }).fetchFn, now: () => NOW });
  assert.equal(r.status, "warn");
  assert.equal(line(r, "the API access token")?.ok, false);
});
