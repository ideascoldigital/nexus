import { asObject } from "../args";
import { ToolInputError, type ToolDefinition } from "../types";

/**
 * A phone call to the user from the Nexus chat (D-123), the same tool a bot
 * gets in its computer (packages/sandbox bot-calls.ts): Nexus places it with
 * the chat's own ElevenLabs voice agent, once the user set up calls.
 */
export const CALL_TOOLS: ToolDefinition<{ message: string }>[] = [
  {
    name: "nexux_call_me",
    description:
      "Phone the user now: a voice agent with your name calls their phone and says your message. Use it when the user asked to be called (\"call me when the deploy is done\", \"llámame si falla\"), or when something truly cannot wait for them to read the chat. Not for routine updates — those go in your reply. Write the message as you would say it to them, in their language, one to three sentences. At most one call a minute.",
    scope: "calls:write",
    inputSchema: {
      type: "object",
      properties: { message: { type: "string", description: "What to tell the user on the phone" } },
      required: ["message"],
      additionalProperties: false,
    },
    parse: (raw) => {
      const o = asObject(raw);
      if (typeof o.message !== "string" || !o.message.trim()) throw new ToolInputError("`message` is required");
      return { message: o.message };
    },
    run: (ctx, args) => ctx.callMe(args.message),
  },
];
