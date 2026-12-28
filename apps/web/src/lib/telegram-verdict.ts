// Approve by writing "sí" / "no". Telegram does not put an inline button on a
// notification (the Apple Watch, a lock screen), but it does let you reply to
// one with text. So the single approval cards remember their two answers, and a
// bare "sí" or "no" from the main chat settles the one it replies to — or, if
// it replies to nothing, the most recent card still open.
//
// Only exact words count, and only while a card is waiting (an hour; ten minutes
// when the word replies to no card): anything else is written to whoever the
// chat is talking to, as always.

import { prisma } from "@nexux/db";

const KEY = "telegram_open_approvals";
export const OPEN_TTL_MS = 60 * 60 * 1000;
/** A bare word that replies to no card only counts for a card this recent. */
export const LOOSE_TTL_MS = 10 * 60 * 1000;
const KEEP = 30;

/** One card waiting for an answer: its message, what "yes" and "no" do (button data), and a name for the reply. */
export type OpenApproval = { m: number; chat: string; y: string; n: string; at: number; label: string; /** Its topic, if it went to one. */ t?: number };

const YES = new Set(["si", "sí", "yes", "y", "s", "aprobar", "aprobado", "apruebo", "enviar", "confirmar", "confirmo", "dale"]);
const NO = new Set(["no", "n", "rechazar", "rechazado", "rechazo", "descartar", "cancelar", "cancela"]);

/** "yes", "no", or null when the text is anything else. Pure. */
export function verdictOf(text: string): "yes" | "no" | null {
  const word = text
    .trim()
    .toLowerCase()
    .replace(/[.!¡¿?,\s]+/g, " ")
    .trim();
  if (YES.has(word)) return "yes";
  if (NO.has(word)) return "no";
  return null;
}

/** The stored list back, dropping what is not an entry or has expired. Pure. */
export function parseOpen(raw: string | null | undefined, now = Date.now()): OpenApproval[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (e): e is OpenApproval =>
        !!e &&
        typeof e.m === "number" &&
        typeof e.chat === "string" &&
        typeof e.y === "string" &&
        typeof e.n === "string" &&
        typeof e.label === "string" &&
        typeof e.at === "number" &&
        now - e.at < OPEN_TTL_MS,
    );
  } catch {
    return [];
  }
}

/**
 * Which card a verdict settles: the one replied to (any card still open), else the
 * newest in that chat — but only a recent one, because a "sí" that replies to
 * nothing may well be for the conversation the chat is talking to. Pure.
 */
export function pickOpen(list: OpenApproval[], chat: string, replyTo?: number, now = Date.now(), thread?: number): OpenApproval | null {
  const mine = list.filter((e) => e.chat === chat);
  if (replyTo !== undefined) return mine.find((e) => e.m === replyTo) ?? null;
  // A bare word in a topic is for that topic's card: in another, it is for that conversation.
  const newest = mine.filter((e) => e.t === thread).sort((a, b) => b.at - a.at)[0];
  return newest && now - newest.at < LOOSE_TTL_MS ? newest : null;
}

async function load(now = Date.now()): Promise<OpenApproval[]> {
  const row = await prisma.settings.findFirst({ where: { key: KEY, isActive: true }, select: { value: true } });
  return parseOpen(row?.value, now);
}

async function store(list: OpenApproval[]): Promise<void> {
  if (list.length === 0) {
    await prisma.settings.deleteMany({ where: { key: KEY } });
    return;
  }
  const value = JSON.stringify(list.slice(-KEEP));
  await prisma.settings.upsert({ where: { key: KEY }, update: { value, isActive: true }, create: { key: KEY, value } });
}

export async function rememberOpen(entry: OpenApproval): Promise<void> {
  await store([...(await load()), entry]);
}

/** A card was settled (by a button or a word): it no longer takes a verdict. */
export async function forgetOpen(chat: string, message: number): Promise<void> {
  const list = await load();
  const next = list.filter((e) => !(e.chat === chat && e.m === message));
  if (next.length !== list.length) await store(next);
}

export async function openFor(chat: string, replyTo?: number, thread?: number): Promise<{ pick: OpenApproval | null; others: number }> {
  const list = (await load()).filter((e) => e.chat === chat);
  const pick = pickOpen(list, chat, replyTo, Date.now(), thread);
  return { pick, others: pick ? list.length - 1 : 0 };
}
