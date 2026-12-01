// Connecting an app from a bot's chat (spec 35). Pure and client-safe: the
// chat and the system prompt share it.
//
// A bot cannot add a tool to itself, and a connection string must never pass
// through the chat. So when a task needs an app from the catalog it does not
// have, the bot ends its reply with a block, and the chat shows that app's
// connect form — the same one as Connect Apps — which saves straight to Nexus:
//
//   ```connect-app
//   {"app": "mongodb", "reason": "to read the users collection"}
//   ```

import { connectorById } from "@/lib/connectors";

export const CONNECT_FENCE = "connect-app";

export type ConnectSpec = { app: string; reason: string | null };

const BLOCK = new RegExp("```" + CONNECT_FENCE + "[ \\t]*\\n([\\s\\S]*?)\\n?```", "g");

/**
 * The apps a reply asks the user to connect, and the reply without the
 * blocks. Unknown apps are dropped (the card would have nothing to show), and
 * each app is asked for once.
 */
export function parseConnectBlocks(text: string | null | undefined): { body: string; connects: ConnectSpec[] } {
  if (!text) return { body: "", connects: [] };
  const connects: ConnectSpec[] = [];
  const body = text.replace(BLOCK, (_, json: string) => {
    try {
      const d = JSON.parse(json.trim()) as Record<string, unknown>;
      const app = typeof d.app === "string" ? d.app.trim().toLowerCase() : "";
      if (connectorById(app) && !connects.some((c) => c.app === app)) {
        const reason = typeof d.reason === "string" && d.reason.trim() ? d.reason.trim().slice(0, 200) : null;
        connects.push({ app, reason });
      }
    } catch {
      // not JSON: ignore the block
    }
    return "";
  });
  return { body: body.trim(), connects };
}

/** What the card sends back once the app is connected, so the bot carries on. */
export const connectedAnswer = (name: string) =>
  `I connected ${name} for you. Its tools are there on this message — carry on with what you were doing.`;
