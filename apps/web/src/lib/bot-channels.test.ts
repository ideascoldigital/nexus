import assert from "node:assert/strict";
import test from "node:test";

import {
  CHANNELS,
  channelBrief,
  channelById,
  channelSignInHosts,
  channelsFor,
  identityIsUsers,
  needsApprovedTemplate,
} from "./bot-channels";

test("every channel fulfils messaging and has a note for the install card", () => {
  assert.ok(CHANNELS.length >= 4);
  for (const c of CHANNELS) {
    assert.equal(c.fulfils, "messaging");
    assert.ok(c.note.length > 20, `${c.id} needs a note`);
  }
  assert.deepEqual(
    channelsFor("messaging").map((c) => c.id),
    ["whatsapp-web", "telegram-web", "simplifybot", "gmail"],
  );
  assert.equal(channelById("nope"), null);
});

test("only the business account is not the user's own identity", () => {
  assert.equal(identityIsUsers(channelById("whatsapp-web")!.caps), true);
  assert.equal(identityIsUsers(channelById("telegram-web")!.caps), true);
  assert.equal(identityIsUsers(channelById("gmail")!.caps), true);
  assert.equal(identityIsUsers(channelById("simplifybot")!.caps), false);
});

test("the Business API needs an approved template until the prospect replies", () => {
  const sb = channelById("simplifybot")!.caps;
  assert.equal(needsApprovedTemplate(sb), true);
  assert.equal(needsApprovedTemplate(sb, { hasReply: true }), false, "the 24h window is open");
  const web = channelById("whatsapp-web")!.caps;
  assert.equal(needsApprovedTemplate(web), false);
});

test("the brief tells a browser channel to stop on a captcha, and never to send alone", () => {
  const web = channelBrief(channelById("whatsapp-web")!);
  assert.match(web, /needs their approval/);
  assert.match(web, /captcha/);
  assert.match(web, /one chat at a time/);
  const sb = channelBrief(channelById("simplifybot")!);
  assert.match(sb, /approved template/);
  assert.doesNotMatch(sb, /captcha/, "no browser, no captcha advice");
});

test("a browser channel names the sites its session lives on", () => {
  // These are what must never travel between bots: a WhatsApp Web session is
  // the user's phone linked to one browser, not a password that copies.
  const hosts = channelSignInHosts();
  for (const c of CHANNELS) {
    if (c.caps.browser) {
      assert.ok(c.hosts?.length, `${c.id} runs in a browser and must say where its session lives`);
      assert.match(c.url ?? "", /^https:\/\//, `${c.id} must say which page the bot opens`);
    } else {
      assert.equal(c.hosts, undefined, `${c.id} has no browser session to protect`);
      assert.equal(c.url, undefined, `${c.id} opens no page`);
    }
  }
  assert.equal(channelById("whatsapp-web")!.url, "https://web.whatsapp.com");
  assert.ok(hosts.includes("whatsapp.com"));
  assert.ok(hosts.includes("telegram.org"));
});

test("the browser brief tells the bot the session is its own, and what to do with a QR", () => {
  const web = channelBrief(channelById("whatsapp-web")!);
  assert.match(web, /session is yours alone/);
  assert.match(web, /QR/);
  assert.match(web, /scan it with their phone/);
  // The one thing a bot must never try on a channel that goes out as the user.
  assert.match(web, /never ask them for a code/);
  assert.doesNotMatch(web, /shared with your teammates/);
});
