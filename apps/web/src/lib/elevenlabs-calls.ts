// Phone and WhatsApp calls when a bot finishes (ElevenLabs Agents): the pure
// half. Which runs earn a call, and the request ElevenLabs takes to place it.
// services/run-calls.ts does the I/O. The settings are a catalog entry
// ("elevenlabs-calls", kind "alert"), sealed like any connector's token.

export const ELEVENLABS_API = "https://api.elevenlabs.io";
export const CALLS_CONNECTOR_ID = "elevenlabs-calls";

/** Calls never come closer together than this, whatever finishes. */
export const CALL_COOLDOWN_MS = 3 * 60_000;
export const DEFAULT_MIN_MINUTES = 2;

export type CallEvent = "finished" | "needs_input" | "failed";

/** What happened, in words the agent can say. */
const EVENT_TEXT: Record<CallEvent, { en: string; es: string }> = {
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
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MIN_MINUTES;
}

/** How long a run took: what it recorded, else start to finish. */
export function runDurationMs(run: FinishedRun): number | null {
  if (typeof run.durationMs === "number") return run.durationMs;
  if (run.startedAt && run.finishedAt) return run.finishedAt.getTime() - run.startedAt.getTime();
  return null;
}

/**
 * Whether a run that just ended earns a call: its event is turned on, it took
 * at least the minimum (a quick reply is read in the chat, not phoned in),
 * and the last call was long enough ago. The reason when it doesn't.
 */
export function shouldCall(
  values: Record<string, string>,
  run: FinishedRun,
  lastCallAt: number | null,
  now = Date.now(),
): { call: true; event: CallEvent } | { call: false; reason: string } {
  const event = eventOf(run);
  if (!event) return { call: false, reason: "not finished" };
  const toggle = { finished: "onFinished", needs_input: "onNeedsInput", failed: "onFailed" }[event];
  if (!on(values[toggle])) return { call: false, reason: `${event} calls are off` };
  const took = runDurationMs(run);
  const min = minMinutes(values) * 60_000;
  if (min > 0 && (took === null || took < min)) return { call: false, reason: "too quick" };
  if (lastCallAt !== null && now - lastCallAt < CALL_COOLDOWN_MS) return { call: false, reason: "called recently" };
  return { call: true, event };
}

export type CallContext = { botName: string; projectName?: string | null; event: CallEvent; summary: string };

/** The variables the agent's prompt and first message can use ({{nexus_summary}}…). */
export function callVariables(c: CallContext): Record<string, string> {
  const summary = c.summary.replace(/\s+/g, " ").trim().slice(0, 600);
  return {
    nexus_bot: c.botName,
    nexus_project: c.projectName ?? "",
    nexus_event: EVENT_TEXT[c.event].en,
    nexus_event_es: EVENT_TEXT[c.event].es,
    nexus_summary: summary || "(no summary)",
  };
}

/** Digits only, as WhatsApp ids and E.164 numbers want them. */
export const digits = (v: string) => v.replace(/\D+/g, "");

/** Which way the call goes, or what is missing for it. Checked on save. */
export function callChannelProblem(values: Record<string, string>): string | null {
  if (values.viaWhatsapp === "true") {
    if (!values.whatsappPhoneNumberId) return "WhatsApp calls need the WhatsApp phone number ID imported in ElevenLabs";
    if (!values.whatsappUserId) return "WhatsApp calls need your WhatsApp number";
    if (!values.whatsappTemplate) return "WhatsApp calls need the name of an approved call-permission template";
    return null;
  }
  if (!values.phoneNumberId) return "Phone calls need the ElevenLabs phone number ID (phnum_…)";
  if (!values.toNumber) return "Phone calls need your phone number";
  return null;
}

/** The ElevenLabs request that places the call. */
export function callRequest(values: Record<string, string>, c: CallContext, base = ELEVENLABS_API): { url: string; body: Record<string, unknown> } {
  const client = { conversation_initiation_client_data: { dynamic_variables: callVariables(c) } };
  if (values.viaWhatsapp === "true") {
    return {
      url: `${base}/v1/convai/whatsapp/outbound-call`,
      body: {
        agent_id: values.agentId,
        whatsapp_phone_number_id: values.whatsappPhoneNumberId,
        whatsapp_user_id: digits(values.whatsappUserId ?? ""),
        whatsapp_call_permission_request_template_name: values.whatsappTemplate,
        whatsapp_call_permission_request_template_language_code: values.whatsappTemplateLanguage || "es",
        ...client,
      },
    };
  }
  return {
    url: `${base}/v1/convai/twilio/outbound-call`,
    body: {
      agent_id: values.agentId,
      agent_phone_number_id: values.phoneNumberId,
      to_number: `+${digits(values.toNumber ?? "")}`,
      ...client,
    },
  };
}
