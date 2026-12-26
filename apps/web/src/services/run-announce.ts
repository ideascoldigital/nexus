/**
 * A bot or project chat's run just ended: tell the user outside Nexus, when
 * they asked for it — a phone call (ElevenLabs) and a WhatsApp message
 * (Simplifybot) and a Telegram message. Each decides on its own and never throws. Neither goes out
 * while the user is looking at that chat (lib/chat-presence).
 */

import { prisma } from "@nexux/db";

import { isWatched } from "@/lib/chat-presence";
import { callForRun } from "@/services/run-calls";
import { telegramForRun } from "@/services/telegram-notify";
import { messageForRun } from "@/services/whatsapp-notify";

export function announceRun(runId: string): void {
  void (async () => {
    const run = await prisma.botRun.findUnique({ where: { id: runId }, select: { botId: true } }).catch(() => null);
    if (run && isWatched(run.botId)) return;
    void callForRun(runId);
    void messageForRun(runId);
    void telegramForRun(runId);
  })();
}
