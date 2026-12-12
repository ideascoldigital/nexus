/**
 * Calls when a bot finishes (ElevenLabs Agents), the I/O half: after a bot or
 * project chat's run ends, read the "Calls (ElevenLabs)" settings and, when
 * the run earns one (lib/elevenlabs-calls), ask ElevenLabs to call the user's
 * phone or WhatsApp with a voice agent that tells them what happened.
 * Never throws into the run's own flow: a failed call is logged.
 */

import { prisma } from "@nexux/db";

import { notificationSummary } from "@/lib/bot-notifications";
import { callRequest, CALLS_CONNECTOR_ID, shouldCall, type CallContext } from "@/lib/elevenlabs-calls";
import { botMayUseAccount } from "@/lib/gmail";
import { storedValues } from "@/services/connector-store";

/** When the last call went out, across all bots (one process, one user). */
let lastCallAt: number | null = null;

export type CallOutcome = { ok: true; conversationId: string | null } | { ok: false; error: string };

/** Ask ElevenLabs to place the call. */
export async function placeCall(values: Record<string, string>, ctx: CallContext, base?: string): Promise<CallOutcome> {
  const { url, body } = callRequest(values, ctx, base);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "xi-api-key": values.apiKey ?? "", "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      message?: string;
      conversation_id?: string | null;
      detail?: unknown;
    };
    if (!res.ok || data.success === false) {
      const detail =
        typeof data.detail === "string"
          ? data.detail
          : Array.isArray(data.detail)
            ? data.detail.map((d) => (d as { msg?: string }).msg).filter(Boolean).join("; ")
            : (data.detail as { message?: string } | undefined)?.message;
      return { ok: false, error: `ElevenLabs: ${data.message || detail || `HTTP ${res.status}`}` };
    }
    return { ok: true, conversationId: data.conversation_id ?? null };
  } catch (err) {
    return { ok: false, error: `ElevenLabs: ${err instanceof Error ? err.message : String(err)}` };
  }
}

async function callSettings(): Promise<{ values: Record<string, string>; botIds: unknown } | null> {
  const row = await prisma.connector.findUnique({ where: { id: CALLS_CONNECTOR_ID } });
  return row ? { values: storedValues(row.config), botIds: row.botIds } : null;
}

/** A run just ended: call the user if it earns a call. */
export async function callForRun(runId: string, opts: { base?: string; now?: number } = {}): Promise<CallOutcome | null> {
  try {
    const settings = await callSettings();
    if (!settings) return null;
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
        botId: true,
        bot: { select: { name: true, project: { select: { name: true } } } },
      },
    });
    if (!run || !botMayUseAccount({ botIds: settings.botIds }, run.botId)) return null;
    const now = opts.now ?? Date.now();
    const decision = shouldCall(settings.values, run, lastCallAt, now);
    if (!decision.call) return null;
    lastCallAt = now;
    const out = await placeCall(
      settings.values,
      {
        botName: run.bot.name,
        projectName: run.bot.project?.name ?? null,
        event: decision.event,
        summary: notificationSummary(run.status === "error" ? run.error : run.result, 600),
      },
      opts.base,
    );
    if (out.ok) console.log(`[calls] called about ${run.bot.name} (${decision.event})`);
    else console.warn(`[calls] could not call about ${run.bot.name}: ${out.error}`);
    return out;
  } catch (err) {
    console.warn("[calls] skipped:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** The settings' "Test call" button: a call now, saying it is a test. */
export async function testCall(base?: string): Promise<CallOutcome> {
  const settings = await callSettings();
  if (!settings) return { ok: false, error: "Save the call settings first." };
  return placeCall(
    settings.values,
    { botName: "Nexus", event: "finished", summary: "Esta es una llamada de prueba de Nexus. This is a test call from Nexus." },
    base,
  );
}

/** For tests: forget the last call. */
export function resetCallCooldown(): void {
  lastCallAt = null;
}
