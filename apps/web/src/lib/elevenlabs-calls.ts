// Phone calls when a bot finishes (ElevenLabs Agents, D-123): the pure half.
// Which runs earn a call, the agent Nexus makes for each bot, the phone number
// it calls from, and the request that places the call. services/run-calls.ts
// does the I/O. The settings are a catalog entry ("elevenlabs-calls", kind
// "alert"), sealed like any connector's token. Calls are phone only: messages
// go through WhatsApp (Simplifybot).

export const ELEVENLABS_API = "https://api.elevenlabs.io";
export const CALLS_CONNECTOR_ID = "elevenlabs-calls";

/** Calls never come closer together than this, whatever finishes. */
export const CALL_COOLDOWN_MS = 3 * 60_000;
export const DEFAULT_MIN_MINUTES = 2;
/** A model that speaks the user's language (the English-only ones don't). */
export const AGENT_TTS_MODEL = "eleven_flash_v2_5";

/** What ElevenLabs agents speak with the flash v2.5 model, by ISO code. */
export const AGENT_LANGUAGES: { value: string; label: string }[] = [
  { value: "es", label: "Español" },
  { value: "en", label: "English" },
  { value: "pt", label: "Português" },
  { value: "pt-br", label: "Português (Brasil)" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
  { value: "it", label: "Italiano" },
  { value: "nl", label: "Nederlands" },
  { value: "pl", label: "Polski" },
  { value: "sv", label: "Svenska" },
  { value: "da", label: "Dansk" },
  { value: "no", label: "Norsk" },
  { value: "fi", label: "Suomi" },
  { value: "cs", label: "Čeština" },
  { value: "sk", label: "Slovenčina" },
  { value: "ro", label: "Română" },
  { value: "hu", label: "Magyar" },
  { value: "hr", label: "Hrvatski" },
  { value: "bg", label: "Български" },
  { value: "el", label: "Ελληνικά" },
  { value: "uk", label: "Українська" },
  { value: "ru", label: "Русский" },
  { value: "tr", label: "Türkçe" },
  { value: "ar", label: "العربية" },
  { value: "hi", label: "हिन्दी" },
  { value: "ta", label: "தமிழ்" },
  { value: "id", label: "Bahasa Indonesia" },
  { value: "ms", label: "Bahasa Melayu" },
  { value: "fil", label: "Filipino" },
  { value: "vi", label: "Tiếng Việt" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
  { value: "zh", label: "中文" },
];

/** What a voice sample says, in the agent's language when we have the words. */
export function voiceSampleText(language: string): string {
  const l = language.toLowerCase();
  if (l.startsWith("es")) return "Hola, soy tu bot de Nexus. Terminé la tarea; te cuento cómo me fue.";
  if (l.startsWith("pt")) return "Olá, sou o seu bot do Nexus. Terminei a tarefa; vou te contar como foi.";
  if (l.startsWith("fr")) return "Bonjour, je suis ton bot Nexus. J'ai terminé la tâche ; je te raconte comment ça s'est passé.";
  if (l.startsWith("de")) return "Hallo, ich bin dein Nexus-Bot. Ich habe die Aufgabe erledigt und erzähle dir, wie es lief.";
  if (l.startsWith("it")) return "Ciao, sono il tuo bot di Nexus. Ho finito il lavoro; ti racconto com'è andata.";
  return "Hi, I'm your Nexus bot. I finished the task; let me tell you how it went.";
}

/** A voice as the settings list it: one of the account's, or one from ElevenLabs' public library. */
export type ElevenVoice = {
  id: string;
  name: string;
  description: string;
  /** Library voices: who shares it (to add it to the account) and a sample in the language. */
  ownerId?: string;
  accent?: string;
  previewUrl?: string;
};

/** "pt-br" → "pt": the library and the labels use the bare language. */
export const baseLanguage = (language: string) => language.toLowerCase().split("-")[0]!;

type RawVoice = {
  voice_id?: string;
  name?: string;
  category?: string;
  labels?: Record<string, string>;
  verified_languages?: { language?: string; accent?: string; locale?: string; preview_url?: string }[];
};

/**
 * The account's voices → what the picker shows, those that speak the language
 * first-class (verified for it, or labelled with it). When none is, all of
 * them: the multilingual model speaks any language with any voice.
 */
export function voiceChoices(raw: unknown, language?: string): ElevenVoice[] {
  const list = ((raw as { voices?: unknown[] } | null)?.voices ?? []) as RawVoice[];
  const lang = language ? baseLanguage(language) : null;
  const speaks = (v: RawVoice) =>
    !lang ||
    (v.verified_languages ?? []).some((l) => (l.language ?? "").toLowerCase() === lang) ||
    (v.labels?.language ?? "").toLowerCase() === lang;
  const all = list.filter((v) => v.voice_id && v.name);
  const fitting = all.filter(speaks);
  return (fitting.length ? fitting : all)
    .map((v) => {
      const verified = (v.verified_languages ?? []).find((l) => (l.language ?? "").toLowerCase() === lang);
      return {
        id: v.voice_id!,
        name: v.name!,
        accent: verified?.accent ?? v.labels?.accent,
        description: [
          v.labels?.gender,
          verified?.accent ?? v.labels?.accent,
          v.labels?.age,
          v.category === "cloned" || v.category === "generated" || v.category === "professional" ? "yours" : "",
        ]
          .filter(Boolean)
          .join(" · "),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** ElevenLabs' public library, in one language → picker entries with their accent and a sample in that language. */
export function libraryChoices(raw: unknown, language: string): ElevenVoice[] {
  const lang = baseLanguage(language);
  const list = ((raw as { voices?: unknown[] } | null)?.voices ?? []) as (RawVoice & {
    public_owner_id?: string;
    accent?: string;
    gender?: string;
    age?: string;
    preview_url?: string;
    language?: string;
  })[];
  return list
    .filter((v) => v.voice_id && v.name && v.public_owner_id)
    .map((v) => {
      const verified = (v.verified_languages ?? []).find((l) => (l.language ?? "").toLowerCase() === lang);
      const accent = (verified?.accent ?? v.accent ?? "").toLowerCase() || undefined;
      return {
        id: v.voice_id!,
        name: v.name!.trim(),
        ownerId: v.public_owner_id!,
        accent,
        previewUrl: verified?.preview_url ?? v.preview_url,
        description: ["library", v.gender, accent, v.age].filter(Boolean).join(" · "),
      };
    });
}

/** The accents a list of voices has, most common first — the picker's accent filter. */
export function voiceAccents(voices: ElevenVoice[]): string[] {
  const count = new Map<string, number>();
  for (const v of voices) if (v.accent) count.set(v.accent, (count.get(v.accent) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([a]) => a);
}

/** "message": the bot chose to call, with something of its own to say. */
export type CallEvent = "finished" | "needs_input" | "failed" | "message";

/** What happened, in words the agent can say. */
export const EVENT_TEXT: Record<CallEvent, { en: string; es: string }> = {
  finished: { en: "finished its task", es: "terminó su tarea" },
  needs_input: { en: "needs your help", es: "necesita tu ayuda" },
  failed: { en: "ran into a problem", es: "tuvo un problema" },
  message: { en: "has something to tell you", es: "tiene algo que contarte" },
};

/** A bot's own calls: at least this far apart, so a loop cannot ring the phone nonstop. */
export const BOT_CALL_GAP_MS = 60_000;

/**
 * When one bot's tasks call the user on their own (the bot's Settings):
 * "default" follows the general rules, "custom" its own, "off" never — it
 * still calls when it decides to (or was asked to), with its call tool.
 */
export type BotCallRules = {
  auto: "default" | "custom" | "off";
  onFinished?: boolean;
  onNeedsInput?: boolean;
  onFailed?: boolean;
  minMinutes?: number;
};

const DEFAULT_RULES: BotCallRules = { auto: "default" };

/** Every bot's rules, kept in the connector's own state (`_botRules`). */
export function readBotRules(values: Record<string, string>): Record<string, BotCallRules> {
  try {
    const raw = JSON.parse(values._botRules || "{}") as Record<string, unknown>;
    const out: Record<string, BotCallRules> = {};
    for (const [id, r] of Object.entries(raw)) {
      const parsed = parseBotRules(r);
      if (parsed) out[id] = parsed;
    }
    return out;
  } catch {
    return {};
  }
}

/** One bot's rules from a request or storage, or null when they make no sense. */
export function parseBotRules(raw: unknown): BotCallRules | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.auto !== "default" && r.auto !== "custom" && r.auto !== "off") return null;
  const out: BotCallRules = { auto: r.auto };
  for (const k of ["onFinished", "onNeedsInput", "onFailed"] as const) if (typeof r[k] === "boolean") out[k] = r[k] as boolean;
  if (typeof r.minMinutes === "number" && Number.isFinite(r.minMinutes) && r.minMinutes >= 0 && r.minMinutes <= 999) {
    out.minMinutes = Math.floor(r.minMinutes);
  }
  return out;
}

export function botRules(values: Record<string, string>, botId: string): BotCallRules {
  return readBotRules(values)[botId] ?? DEFAULT_RULES;
}

/**
 * The settings a bot's finished run is judged by: the general ones, the bot's
 * own on top ("custom"), or null when its tasks never call on their own.
 */
export function rulesFor(values: Record<string, string>, botId: string): Record<string, string> | null {
  const r = botRules(values, botId);
  if (r.auto === "off") return null;
  if (r.auto === "default") return values;
  const own: Record<string, string> = { ...values };
  for (const k of ["onFinished", "onNeedsInput", "onFailed"] as const) if (r[k] !== undefined) own[k] = String(r[k]);
  if (r.minMinutes !== undefined) own.minMinutes = String(r.minMinutes);
  return own;
}

export type FinishedRun = {
  status: string;
  needsInput: boolean;
  startedAt: Date | null;
  finishedAt: Date | null;
  durationMs?: number | null;
};

/** What a finished run can be; "message" only comes from the bot itself. */
export type RunEvent = Exclude<CallEvent, "message">;

export function eventOf(run: Pick<FinishedRun, "status" | "needsInput">): RunEvent | null {
  if (run.status === "error") return "failed";
  if (run.status !== "completed") return null;
  return run.needsInput ? "needs_input" : "finished";
}

const on = (v: string | undefined, dflt = true) => (v === undefined ? dflt : v === "true");

export function minMinutes(values: Record<string, string>): number {
  const n = Number(values.minMinutes);
  return values.minMinutes !== undefined && values.minMinutes !== "" && Number.isFinite(n) && n >= 0 ? n : DEFAULT_MIN_MINUTES;
}

/** How long a run took: what it recorded, else start to finish. */
export function runDurationMs(run: FinishedRun): number | null {
  if (typeof run.durationMs === "number") return run.durationMs;
  if (run.startedAt && run.finishedAt) return run.finishedAt.getTime() - run.startedAt.getTime();
  return null;
}

/**
 * Whether a run that just ended earns an announcement (a call, a WhatsApp):
 * its event is turned on, it took at least the minimum (a quick reply is read
 * in the chat), and the last one went out long enough ago. The reason when not.
 */
export function shouldAnnounce(
  values: Record<string, string>,
  run: FinishedRun,
  lastAt: number | null,
  now = Date.now(),
  cooldownMs = CALL_COOLDOWN_MS,
): { ok: true; event: RunEvent } | { ok: false; reason: string } {
  const event = eventOf(run);
  if (!event) return { ok: false, reason: "not finished" };
  const toggle = { finished: "onFinished", needs_input: "onNeedsInput", failed: "onFailed" }[event];
  if (!on(values[toggle])) return { ok: false, reason: `${event} is off` };
  const took = runDurationMs(run);
  const min = minMinutes(values) * 60_000;
  if (min > 0 && (took === null || took < min)) return { ok: false, reason: "too quick" };
  if (lastAt !== null && now - lastAt < cooldownMs) return { ok: false, reason: "too soon after the last one" };
  return { ok: true, event };
}

export type CallContext = { botName: string; projectName?: string | null; event: CallEvent; summary: string };

/** The variables the agent's prompt and first message use ({{nexus_summary}}…). */
export function callVariables(c: CallContext): Record<string, string> {
  const summary = c.summary.replace(/\s+/g, " ").trim().slice(0, 600) || "-";
  // A call the bot chose opens with its message; one about a run says what happened first.
  const said = c.event === "message";
  return {
    nexus_opening: said ? summary : `I ${EVENT_TEXT[c.event].en}: ${summary}`,
    nexus_opening_es: said ? summary : `${EVENT_TEXT[c.event].es}: ${summary}`,
    nexus_bot: c.botName,
    nexus_project: c.projectName || "-",
    nexus_event: EVENT_TEXT[c.event].en,
    nexus_event_es: EVENT_TEXT[c.event].es,
    nexus_summary: summary,
  };
}

/** Digits only, as E.164 numbers want them. */
export const digits = (v: string) => v.replace(/\D+/g, "");

export const callLanguage = (values: Record<string, string>) => (values.language || "es").trim().toLowerCase();

/**
 * The agent Nexus keeps in ElevenLabs for one bot: it speaks as that bot, in
 * the user's language, opens with what happened, and only reports — anything
 * to do goes back to the chat in Nexus.
 */
export function agentSpec(botName: string, values: Record<string, string>): Record<string, unknown> {
  const lang = callLanguage(values);
  const es = lang.startsWith("es");
  const first = es
    ? `Hola, soy ${botName}, de Nexus. {{nexus_opening_es}}`
    : `Hi, it's ${botName} from Nexus. {{nexus_opening}}`;
  const prompt = [
    `You are ${botName}, one of the user's AI teammates in Nexus, calling them on the phone.`,
    "You called to tell them about your work:",
    "- what happened: {{nexus_event}}",
    "- project: {{nexus_project}}",
    "- summary: {{nexus_summary}}",
    `Speak ${es ? "Spanish" : `the language with code "${lang}"`}, briefly and warmly, like a colleague.`,
    "Answer questions only from what is above. When you don't know, say so and offer to ask it in Nexus.",
    `When they ask you to do something, change something, or give instructions or feedback: never send them to the chat to type it. Say back in one sentence what you understood, ask one short question only when something essential is missing, and tell them you'll take it to Nexus as soon as you hang up and get on it. Never say it is already done.`,
    "When they have nothing else, say goodbye and end the call.",
  ].join("\n");
  return {
    name: `Nexus · ${botName}`.slice(0, 120),
    tags: ["nexus"],
    conversation_config: {
      agent: { first_message: first, language: lang, prompt: { prompt } },
      tts: { model_id: AGENT_TTS_MODEL, ...(values.voiceId ? { voice_id: values.voiceId } : {}) },
    },
    // Read after the call: what the user asked for, sent to the bot's chat as a follow-up.
    platform_settings: {
      data_collection: {
        [FOLLOW_UP_FIELD]: {
          type: "string",
          description:
            `Everything the user asked ${botName} to do, change, check or remember during this call, written as one clear instruction to ${botName}, in the language the user spoke, with every detail they gave (names, numbers, files, deadlines). Leave it empty when they asked for nothing: they only listened, asked questions, thanked or said goodbye.`,
        },
      },
    },
  };
}

/** A signature of what the agent is made from, to update it when that changes. */
export function agentSignature(botName: string, values: Record<string, string>): string {
  return JSON.stringify([botName, callLanguage(values), values.voiceId ?? "", 3]);
}

/** The analysis field each agent fills after a call: what the user asked the bot for. */
export const FOLLOW_UP_FIELD = "nexus_follow_up";

export type ElevenConversation = {
  status?: string;
  transcript?: { role?: string; message?: string | null }[];
  analysis?: { data_collection_results?: Record<string, { value?: unknown }> } | null;
};

/** ElevenLabs is done with the call (and its analysis), or it never connected. */
export const callOver = (c: ElevenConversation) => c.status === "done" || c.status === "failed";

const NOTHING = /^(none|n\/a|null|nothing|ninguna?|nada|-|empty|vac[ií]o)\.?$/i;

/**
 * What the user asked for on a finished call — the agent's analysis, with
 * their own words to check it against — or null when they asked for nothing.
 */
export function followUpOf(c: ElevenConversation): { request: string; said: string[] } | null {
  if (c.status !== "done") return null;
  const raw = c.analysis?.data_collection_results?.[FOLLOW_UP_FIELD]?.value;
  const request = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!request || NOTHING.test(request)) return null;
  const said = (c.transcript ?? [])
    .filter((t) => t.role === "user" && t.message?.trim())
    .map((t) => t.message!.replace(/\s+/g, " ").trim());
  return { request: request.slice(0, 2000), said };
}

/** The follow-up the bot gets in its chat: the request, then what the user said, word for word. */
export function followUpPrompt(f: { request: string; said: string[] }, language = "es"): string {
  const es = language.toLowerCase().startsWith("es");
  const words: string[] = [];
  let size = 0;
  for (const line of f.said) {
    if (size + line.length > 3000) break;
    words.push(`> ${line}`);
    size += line.length;
  }
  return [
    es ? "📞 De la llamada que acabamos de tener — haz esto:" : "📞 From our phone call just now — please do this:",
    "",
    f.request,
    ...(words.length ? ["", es ? "Lo que te dije en la llamada:" : "What I said on the call:", ...words] : []),
  ].join("\n");
}

export type ElevenPhone = { phone_number_id: string; phone_number?: string; label?: string; provider?: string };

/**
 * The number Nexus calls from: the one chosen, else the first that can place
 * calls (Twilio or a SIP trunk). A string says what is missing.
 */
export function pickPhoneNumber(list: ElevenPhone[], wanted?: string): ElevenPhone | string {
  const callable = (list || []).filter((p) => p.provider === "twilio" || p.provider === "sip_trunk");
  if (wanted) {
    const hit = callable.find((p) => p.phone_number_id === wanted || digits(p.phone_number ?? "") === digits(wanted));
    if (hit) return hit;
  }
  if (callable.length) return callable[0]!;
  return "ElevenLabs has no phone number to call from. Import one (Twilio or a SIP trunk) in ElevenLabs → Agents → Phone Numbers.";
}

/** The ElevenLabs request that places the call. */
export function callRequest(
  phone: ElevenPhone,
  agentId: string,
  toNumber: string,
  c: CallContext,
  base = ELEVENLABS_API,
  /** A SIP trunk that wants its own dialing (LIWA: 2528 + country + number, no "+"). */
  dialPrefix = "",
): { url: string; body: Record<string, unknown> } {
  const sip = phone.provider === "sip_trunk";
  const prefix = sip ? digits(dialPrefix) : "";
  return {
    url: `${base}/v1/convai/${sip ? "sip-trunk" : "twilio"}/outbound-call`,
    body: {
      agent_id: agentId,
      agent_phone_number_id: phone.phone_number_id,
      to_number: prefix ? `${prefix}${digits(toNumber)}` : `+${digits(toNumber)}`,
      conversation_initiation_client_data: { dynamic_variables: callVariables(c) },
    },
  };
}

/** The agents Nexus made, by bot id, kept in the connector's own state. */
export type AgentMap = Record<string, { agentId: string; sig: string }>;

export function readAgents(values: Record<string, string>): AgentMap {
  try {
    const v = JSON.parse(values._agents ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as AgentMap) : {};
  } catch {
    return {};
  }
}
