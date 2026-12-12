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

export type CallEvent = "finished" | "needs_input" | "failed";

/** What happened, in words the agent can say. */
export const EVENT_TEXT: Record<CallEvent, { en: string; es: string }> = {
  finished: { en: "finished its task", es: "terminó su tarea" },
  needs_input: { en: "needs your help", es: "necesita tu ayuda" },
  failed: { en: "ran into a problem", es: "tuvo un problema" },
};

export type FinishedRun = {
  status: string;
  needsInput: boolean;
  startedAt: Date | null;
  finishedAt: Date | null;
  durationMs?: number | null;
};

export function eventOf(run: Pick<FinishedRun, "status" | "needsInput">): CallEvent | null {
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
): { ok: true; event: CallEvent } | { ok: false; reason: string } {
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
  const summary = c.summary.replace(/\s+/g, " ").trim().slice(0, 600);
  return {
    nexus_bot: c.botName,
    nexus_project: c.projectName || "-",
    nexus_event: EVENT_TEXT[c.event].en,
    nexus_event_es: EVENT_TEXT[c.event].es,
    nexus_summary: summary || "-",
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
    ? `Hola, soy ${botName}, de Nexus. {{nexus_event_es}}: {{nexus_summary}}`
    : `Hi, it's ${botName} from Nexus. I {{nexus_event}}: {{nexus_summary}}`;
  const prompt = [
    `You are ${botName}, one of the user's AI teammates in Nexus, calling them on the phone.`,
    "You called to tell them what just happened with your work:",
    "- what happened: {{nexus_event}}",
    "- project: {{nexus_project}}",
    "- summary: {{nexus_summary}}",
    `Speak ${es ? "Spanish" : `the language with code "${lang}"`}, briefly and warmly, like a colleague.`,
    "Answer only from what is above. If they ask for more detail or want something done, tell them to reply to you in the Nexus chat, where you will pick it up.",
    "When they have no more questions, say goodbye and end the call.",
  ].join("\n");
  return {
    name: `Nexus · ${botName}`.slice(0, 120),
    tags: ["nexus"],
    conversation_config: {
      agent: { first_message: first, language: lang, prompt: { prompt } },
      tts: { model_id: AGENT_TTS_MODEL, ...(values.voiceId ? { voice_id: values.voiceId } : {}) },
    },
  };
}

/** A signature of what the agent is made from, to update it when that changes. */
export function agentSignature(botName: string, values: Record<string, string>): string {
  return JSON.stringify([botName, callLanguage(values), values.voiceId ?? "", 1]);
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
): { url: string; body: Record<string, unknown> } {
  const path = phone.provider === "sip_trunk" ? "sip-trunk" : "twilio";
  return {
    url: `${base}/v1/convai/${path}/outbound-call`,
    body: {
      agent_id: agentId,
      agent_phone_number_id: phone.phone_number_id,
      to_number: `+${digits(toNumber)}`,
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
