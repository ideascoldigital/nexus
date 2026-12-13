/**
 * A bot or project chat's run just ended: tell the user outside Nexus, when
 * they asked for it — a phone call (ElevenLabs) and a WhatsApp message
 * (Simplifybot). Each decides on its own and never throws.
 */

import { callForRun } from "@/services/run-calls";
import { messageForRun } from "@/services/whatsapp-notify";

export function announceRun(runId: string): void {
  void callForRun(runId);
  void messageForRun(runId);
}
