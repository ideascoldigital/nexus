/**
 * Phone calls when a bot finishes (ElevenLabs Agents, D-123), the I/O half.
 * Nexus keeps one voice agent per bot in the user's ElevenLabs account (made
 * when the bot is chosen, or on its first call), picks the number to call
 * from, and after a long enough run asks ElevenLabs to call the user. Never
 * throws into a run's own flow: a failed call is logged.
 */

import { prisma } from "@nexux/db";

import { notificationSummary } from "@/lib/bot-notifications";
import {
  AGENT_TTS_MODEL,
  agentSignature,
  baseLanguage,
  libraryChoices,
  agentSpec,
  BOT_CALL_GAP_MS,
  botRules,
  callRequest,
  parseBotRules,
  readBotRules,
  rulesFor,
  type BotCallRules,
  CALLS_CONNECTOR_ID,
  callLanguage,
  callOver,
  ELEVENLABS_API,
  followUpOf,
  followUpPrompt,
  pickPhoneNumber,
  readAgents,
  shouldAnnounce,
  voiceChoices,
  voiceSampleText,
  type AgentMap,
  type CallContext,
  type ElevenConversation,
  type ElevenPhone,
  type ElevenVoice,
} from "@/lib/elevenlabs-calls";
import { botMayUseAccount } from "@/lib/gmail";
import { connectorConfig, saveConnectorState } from "@/services/connector-store";

/** When the last call went out, across all bots (one process, one user). */
let lastCallAt: number | null = null;
/** When each bot last called on its own: its run's automatic call is then skipped. */
const botCalledAt = new Map<string, number>();

export type CallOutcome = { ok: true; conversationId: string | null } | { ok: false; error: string };

export class ElevenLabsError extends Error {}

async function eleven<T>(apiKey: string, path: string, init: { method?: string; body?: unknown } = {}, base = ELEVENLABS_API): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? "GET",
    headers: { "xi-api-key": apiKey, ...(init.body ? { "content-type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => ({}))) as T & { success?: boolean; message?: string; detail?: unknown };
  if (!res.ok || data.success === false) {
    const d = data.detail;
    const detail =
      typeof d === "string"
        ? d
        : Array.isArray(d)
          ? d.map((x) => (x as { msg?: string }).msg).filter(Boolean).join("; ")
          : (d as { message?: string } | undefined)?.message;
    throw new ElevenLabsError(`ElevenLabs: ${detail || data.message || `HTTP ${res.status}`}`);
  }
  return data;
}

/**
 * The agent for a bot: the one Nexus made, updated if its name or the
 * language/voice changed, or a new one. Saved in the connector's state.
 */
export async function ensureAgent(values: Record<string, string>, bot: { id: string; name: string }, base?: string): Promise<string> {
  const agents = readAgents(values);
  const sig = agentSignature(bot.name, values);
  const have = agents[bot.id];
  if (have && have.sig === sig) return have.agentId;
  if (have) {
    try {
      await eleven(values.apiKey!, `/v1/convai/agents/${encodeURIComponent(have.agentId)}`, { method: "PATCH", body: agentSpec(bot.name, values) }, base);
      await rememberAgent(bot.id, { agentId: have.agentId, sig });
      return have.agentId;
    } catch (err) {
      // Deleted in ElevenLabs by hand: make it again below.
      if (!(err instanceof ElevenLabsError) || !/not found|404/i.test(err.message)) throw err;
    }
  }
  const made = await eleven<{ agent_id: string }>(values.apiKey!, "/v1/convai/agents/create", { method: "POST", body: agentSpec(bot.name, values) }, base);
  await rememberAgent(bot.id, { agentId: made.agent_id, sig });
  console.log(`[calls] made the ElevenLabs agent for ${bot.name}`);
  return made.agent_id;
}

async function rememberAgent(botId: string, entry: AgentMap[string] | null): Promise<void> {
  const cfg = await connectorConfig(CALLS_CONNECTOR_ID);
  if (!cfg) return;
  const agents = readAgents(cfg.values);
  if (entry) agents[botId] = entry;
  else delete agents[botId];
  await saveConnectorState(CALLS_CONNECTOR_ID, { _agents: JSON.stringify(agents) });
}

/**
 * After the settings or the bot list change: an agent for every bot chosen by
 * name (all bots: each is made on its first call), and the agents of bots no
 * longer chosen removed. The number to call from is checked too, so a bad key
 * or a missing number shows on save.
 */
export async function syncCallAgents(base?: string): Promise<{ made: number; removed: number; from: string }> {
  const cfg = await connectorConfig(CALLS_CONNECTOR_ID);
  if (!cfg) return { made: 0, removed: 0, from: "" };
  const phones = await eleven<{ phone_numbers?: ElevenPhone[] } | ElevenPhone[]>(cfg.values.apiKey!, "/v1/convai/phone-numbers", {}, base);
  const phone = pickPhoneNumber(Array.isArray(phones) ? phones : (phones.phone_numbers ?? []), cfg.values.phoneNumberId);
  if (typeof phone === "string") throw new ElevenLabsError(phone);
  let made = 0;
  let removed = 0;
  const chosen = cfg.botIds ? await prisma.bot.findMany({ where: { id: { in: cfg.botIds } }, select: { id: true, name: true } }) : [];
  for (const bot of chosen) {
    const before = readAgents((await connectorConfig(CALLS_CONNECTOR_ID))!.values)[bot.id];
    await ensureAgent((await connectorConfig(CALLS_CONNECTOR_ID))!.values, bot, base);
    if (!before) made++;
  }
  if (cfg.botIds) {
    const keep = new Set(cfg.botIds);
    for (const [botId, a] of Object.entries(readAgents((await connectorConfig(CALLS_CONNECTOR_ID))!.values))) {
      if (keep.has(botId)) continue;
      await eleven(cfg.values.apiKey!, `/v1/convai/agents/${encodeURIComponent(a.agentId)}`, { method: "DELETE" }, base).catch(() => undefined);
      await rememberAgent(botId, null);
      removed++;
    }
  }
  return { made, removed, from: phone.phone_number ?? phone.phone_number_id };
}

/** Disconnecting: the agents Nexus made go too. */
export async function removeCallAgents(values: Record<string, string>, base?: string): Promise<void> {
  for (const a of Object.values(readAgents(values))) {
    await eleven(values.apiKey!, `/v1/convai/agents/${encodeURIComponent(a.agentId)}`, { method: "DELETE" }, base).catch(() => undefined);
  }
}

/** Place a call: the bot's agent, from the chosen number, to the user. */
export async function placeCall(
  values: Record<string, string>,
  bot: { id: string; name: string },
  ctx: CallContext,
  base?: string,
): Promise<CallOutcome> {
  try {
    const phones = await eleven<{ phone_numbers?: ElevenPhone[] } | ElevenPhone[]>(values.apiKey!, "/v1/convai/phone-numbers", {}, base);
    const phone = pickPhoneNumber(Array.isArray(phones) ? phones : (phones.phone_numbers ?? []), values.phoneNumberId);
    if (typeof phone === "string") return { ok: false, error: phone };
    const agentId = await ensureAgent(values, bot, base);
    const { url, body } = callRequest(phone, agentId, values.toNumber ?? "", ctx, base, values.dialPrefix ?? "");
    const out = await eleven<{ conversation_id?: string | null }>(values.apiKey!, url.slice((base ?? ELEVENLABS_API).length), { method: "POST", body }, base);
    return { ok: true, conversationId: out.conversation_id ?? null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export type FollowUpTarget = { botId: string; conversationId: string | null };
type Enqueue = (botId: string, prompt: string, opts: { hold?: boolean; conversationId?: string | null }) => Promise<unknown>;
export type FollowUpOptions = { base?: string; pollMs?: number; maxMs?: number; enqueue?: Enqueue };

const POLL_MS = 15_000;
/** Longer than any call: ElevenLabs ends them on its own well before. */
const LISTEN_MS = 45 * 60_000;

/** A listening call never holds the process open; a test that waits on one does. */
const pause = (ms: number, hold: boolean) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    if (!hold) t.unref?.();
  });

/**
 * After a call: wait until ElevenLabs has its analysis, and send what the user
 * asked for (if anything) to the bot's chat as their follow-up — the
 * conversation the call came from. Resolves with the prompt sent, or null.
 * Never throws: a missing follow-up is logged.
 */
export async function followUpAfterCall(
  values: Record<string, string>,
  callId: string,
  target: FollowUpTarget,
  opts: FollowUpOptions = {},
): Promise<string | null> {
  const deadline = Date.now() + (opts.maxMs ?? LISTEN_MS);
  try {
    while (Date.now() < deadline) {
      await pause(opts.pollMs ?? POLL_MS, opts.pollMs !== undefined);
      let call: ElevenConversation;
      try {
        call = await eleven<ElevenConversation>(values.apiKey!, `/v1/convai/conversations/${encodeURIComponent(callId)}`, {}, opts.base);
      } catch (err) {
        // Not there yet right after it is placed, or a hiccup: ask again.
        console.warn(`[calls] waiting for call ${callId}: ${err instanceof Error ? err.message : err}`);
        continue;
      }
      if (!callOver(call)) continue;
      const asked = followUpOf(call);
      if (!asked) return null;
      const prompt = followUpPrompt(asked, callLanguage(values));
      const enqueue = opts.enqueue ?? (await import("@/lib/bot-manager")).enqueueBotPrompt;
      await enqueue(target.botId, prompt, { hold: true, conversationId: target.conversationId });
      console.log(`[calls] sent what the user asked on the call to their chat`);
      return prompt;
    }
    console.warn(`[calls] gave up waiting for call ${callId} to end`);
  } catch (err) {
    console.warn(`[calls] could not send the call's follow-up: ${err instanceof Error ? err.message : err}`);
  }
  return null;
}

function listenForFollowUp(values: Record<string, string>, out: CallOutcome, target: FollowUpTarget, opts?: FollowUpOptions): void {
  if (out.ok && out.conversationId) void followUpAfterCall(values, out.conversationId, target, opts);
}

/** A run just ended: call the user if it earns a call. */
export async function callForRun(
  runId: string,
  opts: { base?: string; now?: number; followUp?: FollowUpOptions } = {},
): Promise<CallOutcome | null> {
  try {
    const cfg = await connectorConfig(CALLS_CONNECTOR_ID);
    if (!cfg) return null;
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
        conversationId: true,
        bot: { select: { name: true, project: { select: { name: true } } } },
      },
    });
    if (!run || !botMayUseAccount({ botIds: cfg.botIds }, run.botId)) return null;
    // Its own rules (the bot's Settings), or none: it only calls when it decides to.
    const rules = rulesFor(cfg.values, run.botId);
    if (!rules) return null;
    // It already called about this task itself: once is enough.
    const self = botCalledAt.get(run.botId);
    if (self !== undefined && run.startedAt && self >= run.startedAt.getTime()) return null;
    const now = opts.now ?? Date.now();
    const decision = shouldAnnounce(rules, run, lastCallAt, now);
    if (!decision.ok) return null;
    lastCallAt = now;
    const out = await placeCall(
      cfg.values,
      { id: run.botId, name: run.bot.name },
      {
        botName: run.bot.name,
        projectName: run.bot.project?.name ?? null,
        event: decision.event,
        summary: notificationSummary(run.status === "error" ? run.error : run.result, 600),
      },
      opts.base,
    );
    if (out.ok) {
      console.log(`[calls] called about ${run.bot.name} (${decision.event})`);
      listenForFollowUp(cfg.values, out, { botId: run.botId, conversationId: run.conversationId }, opts.followUp);
    } else console.warn(`[calls] could not call about ${run.bot.name}: ${out.error}`);
    return out;
  } catch (err) {
    console.warn("[calls] skipped:", err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * The bot decided to call (its call tool): because the user asked it to
 * ("call me when the deploy is done"), or something is worth a call. Says it
 * with the bot's voice agent, at most once a minute per bot.
 */
export async function callFromBot(
  botId: string,
  message: string,
  opts: { base?: string; now?: number; followUp?: FollowUpOptions } = {},
): Promise<CallOutcome> {
  const text = message.replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, error: "Say what the call is about (message)." };
  const cfg = await connectorConfig(CALLS_CONNECTOR_ID);
  if (!cfg) return { ok: false, error: "Phone calls are not set up: the user connects them in Nexus → Settings → Channels → Calls." };
  if (!botMayUseAccount({ botIds: cfg.botIds }, botId)) {
    return { ok: false, error: "This bot may not call the user: they choose which bots can in Settings → Channels → Calls." };
  }
  const now = opts.now ?? Date.now();
  const last = botCalledAt.get(botId);
  if (last !== undefined && now - last < BOT_CALL_GAP_MS) {
    return { ok: false, error: "You called less than a minute ago. Wait, or put it in your reply instead." };
  }
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true, name: true, project: { select: { name: true } } } });
  if (!bot) return { ok: false, error: "Unknown bot." };
  botCalledAt.set(botId, now);
  lastCallAt = now;
  const out = await placeCall(cfg.values, bot, { botName: bot.name, projectName: bot.project?.name ?? null, event: "message", summary: text.slice(0, 600) }, opts.base);
  if (out.ok) {
    console.log(`[calls] ${bot.name} called the user`);
    // What the user asks for goes back to the conversation whose task made the call.
    const task = await prisma.botRun.findFirst({ where: { botId, status: "running" }, orderBy: { startedAt: "desc" }, select: { conversationId: true } });
    listenForFollowUp(cfg.values, out, { botId, conversationId: task?.conversationId ?? null }, opts.followUp);
  } else console.warn(`[calls] ${bot.name} could not call: ${out.error}`);
  return out;
}

/** What a bot's Settings show about its calls. */
export async function botCallSettings(botId: string): Promise<{ connected: boolean; allowed: boolean; rules: BotCallRules; general: { onFinished: boolean; onNeedsInput: boolean; onFailed: boolean; minMinutes: number } }> {
  const cfg = await connectorConfig(CALLS_CONNECTOR_ID);
  const v = cfg?.values ?? {};
  const on = (k: string) => v[k] === undefined || v[k] === "true";
  const n = Number(v.minMinutes);
  return {
    connected: Boolean(cfg),
    allowed: Boolean(cfg) && botMayUseAccount({ botIds: cfg!.botIds }, botId),
    rules: botRules(v, botId),
    general: { onFinished: on("onFinished"), onNeedsInput: on("onNeedsInput"), onFailed: on("onFailed"), minMinutes: v.minMinutes && Number.isFinite(n) ? n : 2 },
  };
}

/** Saves a bot's own rules (null when they make no sense). */
export async function saveBotCallRules(botId: string, raw: unknown): Promise<BotCallRules | null> {
  const rules = parseBotRules(raw);
  if (!rules) return null;
  const cfg = await connectorConfig(CALLS_CONNECTOR_ID);
  if (!cfg) return null;
  const all = readBotRules(cfg.values);
  if (rules.auto === "default") delete all[botId];
  else all[botId] = rules;
  await saveConnectorState(CALLS_CONNECTOR_ID, { _botRules: JSON.stringify(all) });
  return rules;
}

/** The settings' "Test call" button: a call now, as the first chosen bot (or "Nexus"). */
export async function testCall(base?: string): Promise<CallOutcome> {
  const cfg = await connectorConfig(CALLS_CONNECTOR_ID);
  if (!cfg) return { ok: false, error: "Save the call settings first." };
  const first = cfg.botIds?.length ? await prisma.bot.findFirst({ where: { id: { in: cfg.botIds } }, select: { id: true, name: true } }) : null;
  const bot = first ?? { id: "nexus", name: "Nexus" };
  const out = await placeCall(
    cfg.values,
    bot,
    { botName: bot.name, event: "finished", summary: "Esta es una llamada de prueba de Nexus. This is a test call from Nexus." },
    base,
  );
  if (first) listenForFollowUp(cfg.values, out, { botId: first.id, conversationId: null });
  return out;
}

/** The key a settings request means: the one just typed, else the saved one. */
async function keyFor(typed?: string): Promise<string | null> {
  if (typed?.trim()) return typed.trim();
  return (await connectorConfig(CALLS_CONNECTOR_ID))?.values.apiKey ?? null;
}

/**
 * The voices for the settings' picker, in the chosen language: the account's
 * own that speak it, and ElevenLabs' public library in that language (with
 * their accents — Colombian, Mexican… — and a sample each), most used first.
 */
export async function listVoices(
  typedKey: string | undefined,
  language: string,
  base?: string,
): Promise<{ mine: ElevenVoice[]; library: ElevenVoice[] }> {
  const key = await keyFor(typedKey);
  if (!key) throw new ElevenLabsError("Paste your ElevenLabs API key first.");
  const lang = baseLanguage(language);
  const [mine, shared] = await Promise.all([
    eleven<unknown>(key, "/v1/voices", {}, base),
    eleven<unknown>(key, `/v1/shared-voices?language=${encodeURIComponent(lang)}&page_size=100&sort=usage_character_count_1y`, {}, base).catch(
      () => ({ voices: [] }),
    ),
  ]);
  const own = voiceChoices(mine, language);
  const ownIds = new Set(own.map((v) => v.id));
  return { mine: own, library: libraryChoices(shared, language).filter((v) => !ownIds.has(v.id)) };
}

/** A library voice the user picked: added to their ElevenLabs voices, so agents can speak with it. */
export async function addLibraryVoice(ownerId: string, voiceId: string, name: string, typedKey?: string, base?: string): Promise<string> {
  const key = await keyFor(typedKey);
  if (!key) throw new ElevenLabsError("Paste your ElevenLabs API key first.");
  const added = await eleven<{ voice_id: string }>(
    key,
    `/v1/voices/add/${encodeURIComponent(ownerId)}/${encodeURIComponent(voiceId)}`,
    { method: "POST", body: { new_name: name.slice(0, 100) } },
    base,
  );
  return added.voice_id;
}

/** A few seconds of a voice saying a line in the language, as mp3, to hear it before choosing. */
export async function voiceSample(voiceId: string, language: string, typedKey?: string, base = ELEVENLABS_API): Promise<Buffer> {
  const key = await keyFor(typedKey);
  if (!key) throw new ElevenLabsError("Paste your ElevenLabs API key first.");
  const res = await fetch(`${base}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_64`, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify({ text: voiceSampleText(language), model_id: AGENT_TTS_MODEL, language_code: language.split("-")[0] }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { detail?: { message?: string } | string };
    const why = typeof data.detail === "string" ? data.detail : data.detail?.message;
    throw new ElevenLabsError(`ElevenLabs: ${why || `HTTP ${res.status}`}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/** For tests: forget the last call. */
export function resetCallCooldown(opts: { keepBotCalls?: boolean } = {}): void {
  lastCallAt = null;
  if (!opts.keepBotCalls) botCalledAt.clear();
}
