// Connectors (spec 35), the browser's side. The catalog itself is lib/connectors.
import type { ConnectorStatus } from "@/services/connector-store";

export type { ConnectorStatus };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (body as { error?: unknown }).error;
    throw new Error(typeof err === "string" ? err : `Request failed (${res.status})`);
  }
  return body as T;
}

export const listConnectors = () => call<ConnectorStatus[]>("/api/connectors");

/** Saved; for Calls also what Nexus did in ElevenLabs, or what stopped it. */
export type SaveResult = { ok: true; warning?: string; calls?: { made: number; removed: number; from: string } };

export const saveConnector = (id: string, values: Record<string, string | boolean>, botIds?: string[] | null) =>
  call<SaveResult>(`/api/connectors/${id}`, { method: "PUT", body: JSON.stringify({ values, botIds }) });

export const setConnectorBots = (id: string, botIds: string[] | null) =>
  call<SaveResult>(`/api/connectors/${id}`, { method: "PATCH", body: JSON.stringify({ botIds }) });

export const disconnectConnector = (id: string) => call<{ ok: true }>(`/api/connectors/${id}`, { method: "DELETE" });

/** Calls: ring the user now. WhatsApp: message them now. To check the settings. */
export const testConnector = (id: string) =>
  call<{ ok: true; conversationId?: string | null; template?: string; text?: string }>(`/api/connectors/${id}/test`, { method: "POST", body: "{}" });

export type ElevenVoice = { id: string; name: string; description: string };

/** Calls: the voices in the ElevenLabs account (the key just typed, else the saved one). */
export const listElevenVoices = (apiKey?: string) =>
  call<{ voices: ElevenVoice[] }>(`/api/connectors/elevenlabs-calls/voices`, { method: "POST", body: JSON.stringify({ apiKey: apiKey || undefined }) }).then((r) => r.voices);

/** Calls: a voice saying a line in the language, as audio to play. */
export async function elevenVoiceSample(voiceId: string, language: string, apiKey?: string): Promise<Blob> {
  const res = await fetch(`/api/connectors/elevenlabs-calls/voices/sample`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ voiceId, language, apiKey: apiKey || undefined }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.blob();
}
