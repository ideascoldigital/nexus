import type { TokenUsage } from "@nexux/sandbox";

/** A run's tokens as the BotRun columns that keep them; nothing when unknown. */
export function tokenColumns(t: TokenUsage | null | undefined) {
  if (!t) return {};
  return {
    inputTokens: t.input,
    outputTokens: t.output,
    cacheReadTokens: t.cacheRead,
    cacheWriteTokens: t.cacheWrite,
    model: t.model,
  };
}
