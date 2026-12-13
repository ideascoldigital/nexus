/**
 * WhatsApp messages to the user when a bot finishes, needs them or fails
 * (D-122), through Simplifybot's public API with the WhatsApp app's key. The
 * template is chosen on its own (lib/whatsapp-templates): the bot's name,
 * what happened and a summary fill the approved template that fits. Never
 * throws into a run's own flow.
 */

import { prisma } from "@nexux/db";

import { notificationSummary } from "@/lib/bot-notifications";
import { EVENT_TEXT, shouldAnnounce, type CallEvent } from "@/lib/elevenlabs-calls";
import { SIMPLIFYBOT_API_URL } from "@/lib/whatsapp-mcp";
import { pickWhatsappTemplate, type WaTemplate } from "@/lib/whatsapp-templates";
import { connectorConfig } from "@/services/connector-store";

export const WHATSAPP_CONNECTOR_ID = "whatsapp";
/** Simplifybot allows 10 templates an hour to one contact: keep well under it. */
const MESSAGE_COOLDOWN_MS = 2 * 60_000;

let lastMessageAt: number | null = null;

export type MessageOutcome = { ok: true; template: string; text: string } | { ok: false; error: string };

async function simplifybot<T>(values: Record<string, string>, path: string, body?: unknown): Promise<T> {
  const base = (values.apiUrl || SIMPLIFYBOT_API_URL).replace(/\/$/, "");
  const res = await fetch(`${base}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "x-api-key": values.token ?? "", accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => ({}))) as T & { code?: string; message?: string | string[] };
  if (!res.ok) {
    const why = [data.code, Array.isArray(data.message) ? data.message.join("; ") : data.message].filter(Boolean).join(": ");
    throw new Error(`Simplifybot: ${why || `HTTP ${res.status}`}`);
  }
  return data;
}

/** One message to the user's own WhatsApp, in the approved template that fits. */
export async function messageUser(
  values: Record<string, string>,
  m: { botName: string; projectName?: string | null; event: CallEvent; summary: string },
): Promise<MessageOutcome> {
  try {
    if (!values.notifyTo) return { ok: false, error: "Add your number under \"Message me at\" first." };
    const es = (values.notifyLanguage || "es").toLowerCase().startsWith("es");
    const who = m.projectName ? `${m.botName} (${m.projectName})` : m.botName;
    const what = es ? EVENT_TEXT[m.event].es : EVENT_TEXT[m.event].en;
    const list = await simplifybot<{ data?: WaTemplate[] }>(values, "/public/whatsapp-templates?status=APPROVED");
    const pick = pickWhatsappTemplate(list.data ?? [], {
      parts: [who, what, m.summary || "-"],
      language: values.notifyLanguage || "es",
      prefer: values.notifyTemplate || undefined,
      allowNoParams: true,
    });
    if (!pick.ok) return { ok: false, error: pick.error };
    await simplifybot(values, "/public/messages/template", {
      phone: values.notifyTo,
      template: { name: pick.name, ...(pick.language ? { language: pick.language } : {}), parameters: pick.parameters },
    });
    return { ok: true, template: pick.name, text: pick.preview };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** A run just ended: message the user if it earns one. */
export async function messageForRun(runId: string, opts: { now?: number } = {}): Promise<MessageOutcome | null> {
  try {
    const cfg = await connectorConfig(WHATSAPP_CONNECTOR_ID);
    if (!cfg?.values.notifyTo) return null;
    const run = await prisma.botRun.findUnique({
      where: { id: runId },
      select: {
        status: true,
        needsInput: true,
        result: true,
        error: true,
        startedAt: true,
        finishedAt: true,
        durationMs: true,
        bot: { select: { name: true, project: { select: { name: true } } } },
      },
    });
    if (!run) return null;
    const now = opts.now ?? Date.now();
    const decision = shouldAnnounce(cfg.values, run, lastMessageAt, now, MESSAGE_COOLDOWN_MS);
    if (!decision.ok) return null;
    lastMessageAt = now;
    const out = await messageUser(cfg.values, {
      botName: run.bot.name,
      projectName: run.bot.project?.name ?? null,
      event: decision.event,
      summary: notificationSummary(run.status === "error" ? run.error : run.result, 500),
    });
    if (out.ok) console.log(`[whatsapp] messaged about ${run.bot.name} (${decision.event}) with ${out.template}`);
    else console.warn(`[whatsapp] could not message about ${run.bot.name}: ${out.error}`);
    return out;
  } catch (err) {
    console.warn("[whatsapp] skipped:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** The settings' "Send test message" button. */
export async function testMessage(): Promise<MessageOutcome> {
  const cfg = await connectorConfig(WHATSAPP_CONNECTOR_ID);
  if (!cfg) return { ok: false, error: "Connect WhatsApp first." };
  return messageUser(cfg.values, { botName: "Nexus", event: "finished", summary: "Mensaje de prueba de Nexus." });
}

/** For tests: forget the last message. */
export function resetMessageCooldown(): void {
  lastMessageAt = null;
}
