// Channels (spec 43): a team never names WhatsApp. It asks for `messaging` and
// the person picks what fulfils it when they install it, so the same team runs
// on whichever channel the company already uses.
//
// Every channel is the SAME five operations. If a channel needs a sixth, it is
// not a channel — ElevenLabs calls (D-123) do not belong here.
//
//   find(contact)            who this is, verified
//   history(contact)         what has already been said
//   propose(contact, text)   leaves a send ready for a person to approve
//   send(approved)           it goes out
//   inbox()                  who answered since last time
//
// What differs between them is declared as capabilities and read by the bot,
// never branched on in a team. Pure and client-safe.

/** Free text: `always`, or only inside a reply window (WhatsApp's 24 hours). */
export type FreeText = "always" | "after_reply";
/** Writing to someone who has not written first. */
export type ColdOpen = "yes" | "limited" | "template_only";
/** Whose name it goes out under. `own_*` means the person's own identity. */
export type ChannelIdentity = "own_number" | "own_account" | "own_mailbox" | "business_account";

export type ChannelCapabilities = {
  freeText: FreeText;
  coldOpen: ColdOpen;
  identity: ChannelIdentity;
  /** How much of the conversation the bot can read back. */
  history: "full" | "api" | "threads";
  /**
   * Driven by the bot's own Chromium (spec 31). Its sign-in is a phone linked to
   * THAT browser — scanned once, by the user — so unlike every other site, it is
   * never shared with the other bots and only one bot carries the channel.
   */
  browser: boolean;
  /** What goes wrong when it is used too hard. */
  risk: "number_ban" | "account_ban" | "domain_reputation" | "none";
};

export type ChannelDescriptor = {
  id: string;
  label: string;
  /** What it fulfils in a team's `needs.channels`. */
  fulfils: "messaging";
  caps: ChannelCapabilities;
  /** One line for the install card, in the user's language. */
  note: string;
  /** For a browser channel: the page the bot opens, and where the user scans the QR. */
  url?: string;
  /**
   * For a browser channel: the sites its session belongs to. Their cookies never
   * travel between bots (shared-cookies.ts reads this) — the session itself is
   * not in them anyway, so copying would grant no access and only leave the
   * domain's cookies in a browser that never linked a phone. A family, not a
   * page: `whatsapp.com` covers `web.whatsapp.com` and its siblings.
   */
  hosts?: readonly string[];
};

export const CHANNELS: readonly ChannelDescriptor[] = [
  {
    id: "whatsapp-web",
    label: "WhatsApp Web",
    fulfils: "messaging",
    caps: { freeText: "always", coldOpen: "yes", identity: "own_number", history: "full", browser: true, risk: "number_ban" },
    note: "Tu número · texto libre siempre · puede escribir a quien no te ha escrito · el riesgo es que lo reporten",
    url: "https://web.whatsapp.com",
    hosts: ["whatsapp.com", "whatsapp.net"],
  },
  {
    id: "telegram-web",
    label: "Telegram Web",
    fulfils: "messaging",
    caps: { freeText: "always", coldOpen: "limited", identity: "own_account", history: "full", browser: true, risk: "account_ban" },
    note: "Tu cuenta · texto libre siempre · escribir en frío depende de la privacidad de cada quien",
    url: "https://web.telegram.org",
    hosts: ["telegram.org", "t.me"],
  },
  {
    id: "simplifybot",
    label: "WhatsApp Business · Simplifybot",
    fulfils: "messaging",
    // D-122: the API sends approved templates only, which is also WhatsApp's
    // rule outside a 24-hour conversation.
    caps: { freeText: "after_reply", coldOpen: "template_only", identity: "business_account", history: "api", browser: false, risk: "none" },
    note: "Cuenta de empresa · fuera de las 24 h solo plantillas aprobadas, así que el primer mensaje suena a plantilla",
  },
  {
    id: "gmail",
    label: "Correo (Gmail)",
    fulfils: "messaging",
    caps: { freeText: "always", coldOpen: "yes", identity: "own_mailbox", history: "threads", browser: false, risk: "domain_reputation" },
    note: "Tu buzón · texto libre · abre en frío, pero mide bastante peor como primer contacto",
  },
] as const;

export function channelById(id: string | null | undefined): ChannelDescriptor | null {
  return CHANNELS.find((c) => c.id === id) ?? null;
}

export function channelsFor(need: string): ChannelDescriptor[] {
  return CHANNELS.filter((c) => c.fulfils === need);
}

/** True when the channel goes out as the person, so approval can't be turned off. */
export function identityIsUsers(caps: ChannelCapabilities): boolean {
  return caps.identity !== "business_account";
}

/**
 * Whether this touch has to be an approved template rather than written text.
 * `hasReply` is whether the prospect has replied (the open window).
 */
export function needsApprovedTemplate(caps: ChannelCapabilities, { hasReply = false } = {}): boolean {
  if (caps.freeText === "always") return false;
  return !hasReply;
}

/**
 * What a bot is told about the channel it has. The judgement for a template-only
 * first touch lives in the skill (keep it short, save the value for the second
 * touch); this only states the facts it needs.
 */
export function channelBrief(c: ChannelDescriptor): string {
  const lines = [
    `Your channel is ${c.label} (id ${c.id}).`,
    c.caps.freeText === "always"
      ? "You can write free text at any time."
      : "Outside a 24-hour conversation you can only send an approved template, so the first touch is a template with slots; once they reply you can write freely.",
    c.caps.coldOpen === "yes"
      ? "You may write to someone who has not written to you."
      : c.caps.coldOpen === "limited"
        ? "Writing to someone who has not written to you may be refused by their privacy settings; if it is, say so and don't retry."
        : "You cannot open with free text: use an approved template.",
    identityIsUsers(c.caps)
      ? "It goes out as the user, so every send needs their approval on the card. Never send one yourself."
      : "It goes out as the business account.",
  ];
  if (c.caps.browser) {
    lines.push(
      `It runs at ${c.url} in your own Chromium, and the session is yours alone: it is their phone linked to THIS browser, not a password, so no teammate can do it for you and you cannot do it for them.`,
      "If it asks you to sign in — a QR code, a linked-devices screen — STOP and ask the user to open your computer and scan it with their phone. Never type their number into a login form, never ask them for a code, and never look for another way in.",
      "Work one chat at a time, and if the site shows a captcha or warns about unusual traffic, STOP and tell the user — never retry.",
    );
  }
  return lines.join(" ");
}

/** The sites whose cookies are a browser channel's session: never shared between bots. */
export function channelSignInHosts(): string[] {
  return CHANNELS.flatMap((c) => c.hosts ?? []);
}
