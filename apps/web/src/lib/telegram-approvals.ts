// Approvals from the phone: what waits for the person in Nexus — a teammate's
// touch or email card, or a confirm card from a project chat — also arrives in
// Telegram with its buttons, so they can approve from afar.
//
// It is the same gate, not a second one. A tap here calls the very route
// handlers the web cards call (touch, mail, confirm), so every rule they hold —
// once per card, the batch pacing, the Gmail account check — applies unchanged.
// The only new rule is who may tap: the GLOBAL chat only. A project chat can be
// a group with other people in it; approving what goes out under the user's name
// is theirs alone.
//
// Off with the setting `telegram_approvals` = "off". Everything no-ops when
// Telegram is not configured.

import { NextRequest } from "next/server";
import { prisma } from "@nexux/db";
import { channelById } from "@/lib/bot-channels";
import { parseMailState, type MailDraft } from "@/lib/bot-mail";
import { splitReply } from "@/lib/bot-routines";
import { parseTouchState, type TouchDraft } from "@/lib/bot-touch";
import { escapeHtml, getBotToken, getGlobalChatId } from "@/lib/telegram";
import { telegramGate } from "@/lib/telegram-presence";
import type { Active } from "@/lib/telegram-active";
import { deliver } from "@/lib/telegram-topics";
import { rememberOpen } from "@/lib/telegram-verdict";
import { findSetting } from "@/lib/workspace";

/** More cards than this stay in Nexus: a phone is no place to page through them. */
export const MAX_CARDS_IN_CHAT = 15;

export type ApprovalTap =
  | { kind: "touch"; runId: string; index: number | "all"; act: "send" | "discard" }
  | { kind: "mail"; runId: string; index: number | "all"; act: "send" | "draft" | "discard" }
  | { kind: "confirm"; botId: string; actionId: string; act: "approve" | "cancel" };

const TAP = /^ap:([tmc]):([A-Za-z0-9_]+):([A-Za-z0-9_*]+):([a-z])$/;

/** What a button carries (Telegram allows 64 bytes). Null for anything that is not ours. */
export function parseTap(data: string | undefined): ApprovalTap | null {
  const m = data?.match(TAP);
  if (!m) return null;
  const [, k, id, ref, a] = m as unknown as [string, string, string, string, string];
  if (k === "c") {
    if (a !== "a" && a !== "c") return null;
    return { kind: "confirm", botId: id, actionId: ref, act: a === "a" ? "approve" : "cancel" };
  }
  const index = ref === "*" ? "all" : /^\d{1,2}$/.test(ref) ? Number(ref) : null;
  if (index === null) return null;
  if (k === "t") {
    if (a !== "s" && a !== "d") return null;
    return { kind: "touch", runId: id, index, act: a === "s" ? "send" : "discard" };
  }
  if (a !== "s" && a !== "r" && a !== "d") return null;
  return { kind: "mail", runId: id, index, act: a === "s" ? "send" : a === "r" ? "draft" : "discard" };
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function touchText(botName: string, t: TouchDraft): string {
  const channel = channelById(t.channel)?.label ?? t.channel;
  const head = `📨 <b>${escapeHtml(botName)}</b>${t.prospect ? ` · ${escapeHtml(t.prospect)}` : ""}`;
  const cadence = t.touch ? ` · toque ${t.touch}${t.of ? `/${t.of}` : ""}` : "";
  return [
    head,
    `${escapeHtml(channel)} → <code>${escapeHtml(t.to)}</code>${cadence}`,
    "",
    `<blockquote>${escapeHtml(cut(t.text, 2500))}</blockquote>`,
    ...(t.review ? ["", `🔎 Revisor: ${escapeHtml(cut(t.review, 400))}`] : []),
  ].join("\n");
}

export function mailText(botName: string, m: MailDraft): string {
  return [
    `✉️ <b>${escapeHtml(botName)}</b>`,
    `${m.from ? `De <code>${escapeHtml(m.from)}</code> · ` : ""}Para <code>${escapeHtml(cut(m.to, 200))}</code>`,
    `<b>${escapeHtml(cut(m.subject || "(sin asunto)", 200))}</b>`,
    "",
    `<blockquote>${escapeHtml(cut(m.body, 2500))}</blockquote>`,
  ].join("\n");
}

type Button = { text: string; callback_data: string };

const VERDICT_HINT = "\n\n<i>Responde «sí» o «no», o toca un botón.</i>";

/** Send a card. With `verdict`, a plain "sí" / "no" reply settles it too (telegram-verdict.ts). */
async function send(
  token: string,
  chatId: string,
  html: string,
  rows: Button[][],
  verdict?: { yes: string; no: string; label: string },
  about: Active | null = null,
): Promise<void> {
  // Into the topic of the conversation or bot that wrote it, where the chat has topics.
  const sent = await deliver(token, chatId, about, {
    text: verdict ? html + VERDICT_HINT : html,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: rows },
  });
  if (verdict && sent) {
    await rememberOpen({ m: sent.message_id, chat: chatId, y: verdict.yes, n: verdict.no, at: Date.now(), label: verdict.label, ...(sent.thread !== undefined ? { t: sent.thread } : {}) });
  }
}

/** The chat and token approvals go to, or null when off or not set up. */
async function target(workspaceId: string): Promise<{ token: string; chatId: string } | null> {
  if ((await findSetting("telegram_approvals", workspaceId)) === "off") return null;
  const token = await getBotToken(workspaceId);
  const chatId = await getGlobalChatId(workspaceId);
  return token && chatId ? { token, chatId } : null;
}

/**
 * A finished reply of a bot: send its still-open touch and email cards to the
 * phone. Called once, when the run is saved; never throws.
 */
export async function notifyRunApprovals(runId: string): Promise<void> {
  // At the Mac the cards are on screen; they go to the phone when the user leaves, if still open.
  const ws = await prisma.botRun
    .findUnique({ where: { id: runId }, select: { bot: { select: { workspaceId: true } } } })
    .then((r) => r?.bot.workspaceId ?? null)
    .catch(() => null);
  await telegramGate("needs", `approvals:${runId}`, () => sendRunApprovals(runId), ws).catch(() => undefined);
}

async function sendRunApprovals(runId: string): Promise<void> {
  try {
    const run = await prisma.botRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        status: true,
        result: true,
        touchState: true,
        mailState: true,
        botId: true,
        conversationId: true,
        bot: { select: { name: true, workspaceId: true, projectId: true } },
      },
    });
    if (!run || run.status !== "completed" || !run.result) return;
    const about: Active | null = run.conversationId ? { k: "conv", id: run.conversationId } : run.bot.projectId === null ? { k: "bot", id: run.botId } : null;
    const reply = splitReply(run.result);
    if (!reply.touches.length && !reply.mails.length) return;
    const to = await target(run.bot.workspaceId);
    if (!to) return;

    const touchState = parseTouchState(run.touchState);
    const mailState = parseMailState(run.mailState);
    const openTouches = reply.touches.map((t, i) => ({ t, i })).filter(({ i }) => !touchState[i]);
    const openMails = reply.mails.map((m, i) => ({ m, i })).filter(({ i }) => !mailState[i]);

    const name = run.bot.name;
    const group = async (kind: "t" | "m", count: number, noun: string) => {
      // One tap for the lot, only when every card of it is on the screen to be read.
      if (count < 2 || count > MAX_CARDS_IN_CHAT) return;
      await send(to.token, to.chatId, `📋 <b>${escapeHtml(name)}</b>: ${count} ${noun} esperan tu OK. Léelos abajo; ✅ los aprueba todos (salen con pausa entre cada uno).`, [
        [{ text: `✅ Aprobar los ${count}`, callback_data: `ap:${kind}:${run.id}:*:s` }],
      ], undefined, about);
    };

    await group("t", openTouches.length, "mensajes");
    for (const { t, i } of openTouches.slice(0, MAX_CARDS_IN_CHAT)) {
      await send(to.token, to.chatId, touchText(name, t), [
        [
          { text: "✅ Enviar", callback_data: `ap:t:${run.id}:${i}:s` },
          { text: "❌ Descartar", callback_data: `ap:t:${run.id}:${i}:d` },
        ],
      ], { yes: `ap:t:${run.id}:${i}:s`, no: `ap:t:${run.id}:${i}:d`, label: `${name}${t.prospect ? ` · ${t.prospect}` : ""}` }, about);
    }
    await group("m", openMails.length, "correos");
    for (const { m, i } of openMails.slice(0, MAX_CARDS_IN_CHAT)) {
      await send(to.token, to.chatId, mailText(name, m), [
        [
          { text: "✅ Enviar", callback_data: `ap:m:${run.id}:${i}:s` },
          { text: "📝 Borrador", callback_data: `ap:m:${run.id}:${i}:r` },
        ],
        [{ text: "❌ Descartar", callback_data: `ap:m:${run.id}:${i}:d` }],
      ], { yes: `ap:m:${run.id}:${i}:s`, no: `ap:m:${run.id}:${i}:d`, label: `${name} · ${cut(m.subject || "(sin asunto)", 40)}` }, about);
    }
    const extra = Math.max(0, openTouches.length - MAX_CARDS_IN_CHAT) + Math.max(0, openMails.length - MAX_CARDS_IN_CHAT);
    if (extra > 0) {
      await deliver(to.token, to.chatId, about, {
        text: `…y ${extra} más de ${escapeHtml(name)}: apruébalos en Nexus.`,
        parse_mode: "HTML",
      });
    }
  } catch (err) {
    console.warn("[telegram] approvals notify failed:", err instanceof Error ? err.message : err);
  }
}

/** A project chat asked for the user's OK (spec 39): put Confirm / Cancel on the phone. */
export async function notifyConfirmation(botId: string, actionId: string, summary: string): Promise<void> {
  const ws = await prisma.bot
    .findUnique({ where: { id: botId }, select: { workspaceId: true } })
    .then((b) => b?.workspaceId ?? null)
    .catch(() => null);
  await telegramGate("needs", `confirm:${actionId}`, () => sendConfirmation(botId, actionId, summary), ws).catch(() => undefined);
}

async function sendConfirmation(botId: string, actionId: string, summary: string): Promise<void> {
  try {
    const { isConfirmationOpen } = await import("@/lib/nexus-confirmations");
    if (!isConfirmationOpen(actionId)) return;
    const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { name: true, workspaceId: true } });
    if (!bot) return;
    const to = await target(bot.workspaceId);
    if (!to) return;
    await send(to.token, to.chatId, `🔐 <b>${escapeHtml(bot.name)}</b> pide tu OK:\n${escapeHtml(cut(summary, 1500))}`, [
      [
        { text: "✅ Confirmar", callback_data: `ap:c:${botId}:${actionId}:a` },
        { text: "❌ Cancelar", callback_data: `ap:c:${botId}:${actionId}:c` },
      ],
    ], { yes: `ap:c:${botId}:${actionId}:a`, no: `ap:c:${botId}:${actionId}:c`, label: `${bot.name} · ${cut(summary, 40)}` });
  } catch (err) {
    console.warn("[telegram] confirmation notify failed:", err instanceof Error ? err.message : err);
  }
}

type RouteFn = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

async function callRoute(fn: RouteFn, params: Record<string, string>, body: unknown): Promise<{ ok: boolean; error?: string }> {
  const req = new NextRequest("http://localhost/internal/telegram-approval", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await fn(req, { params: Promise.resolve(params) });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  return res.ok ? { ok: true } : { ok: false, error: json.error ?? `error ${res.status}` };
}

/** Run a tap through the web routes. `done` is what the message says afterwards. */
export async function applyTap(tap: ApprovalTap): Promise<{ ok: boolean; done: string }> {
  try {
    if (tap.kind === "confirm") {
      const { POST } = await import("@/app/api/bots/[botId]/confirm/[actionId]/route");
      const r = await callRoute(POST as unknown as RouteFn, { botId: tap.botId, actionId: tap.actionId }, { decision: tap.act });
      return r.ok
        ? { ok: true, done: tap.act === "approve" ? "✅ Confirmado" : "❌ Cancelado" }
        : { ok: false, done: `⚠️ ${r.error}` };
    }

    const run = await prisma.botRun.findUnique({
      where: { id: tap.runId },
      select: { botId: true, status: true, result: true, touchState: true, mailState: true },
    });
    if (!run) return { ok: false, done: "⚠️ Ya no existe." };
    const reply = splitReply(run.result);
    const isTouch = tap.kind === "touch";
    const cards: unknown[] = isTouch ? reply.touches : reply.mails;
    const state = isTouch ? parseTouchState(run.touchState) : parseMailState(run.mailState);
    const params = { botId: run.botId, runId: tap.runId };
    const key = isTouch ? "touch" : "mail";
    const mod = isTouch
      ? await import("@/app/api/bots/[botId]/runs/[runId]/touch/route")
      : await import("@/app/api/bots/[botId]/runs/[runId]/mail/route");
    const fn = mod.POST as unknown as RouteFn;

    if (tap.index === "all") {
      const open = cards.map((c, i) => ({ index: i, [key]: c })).filter(({ index }) => !state[index]);
      if (open.length === 0) return { ok: false, done: "⚠️ Ya estaban atendidos." };
      const body =
        open.length === 1
          ? { index: open[0]!.index, action: "send", [key]: open[0]![key] }
          : { action: "send", items: open };
      const r = await callRoute(fn, params, body);
      return r.ok
        ? { ok: true, done: `✅ ${open.length} aprobados — salen uno a uno, con pausa` }
        : { ok: false, done: `⚠️ ${r.error}` };
    }

    if (tap.index >= cards.length) return { ok: false, done: "⚠️ Ya no está en la respuesta." };
    const r = await callRoute(fn, params, { index: tap.index, action: tap.act, [key]: cards[tap.index] });
    if (!r.ok) return { ok: false, done: `⚠️ ${r.error}` };
    const done =
      tap.act === "discard" ? "❌ Descartado" : tap.act === "draft" ? "📝 Guardado como borrador" : "✅ Enviado — en cola";
    return { ok: true, done };
  } catch (err) {
    return { ok: false, done: `⚠️ ${err instanceof Error ? err.message : "No se pudo"}` };
  }
}
