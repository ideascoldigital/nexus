"use client";

// The menu above the composer while an "@name" is being typed: the
// workspace's bots and project chats. Picking one writes "@Name " — the bot
// reading the message hands that part to them (lib/bot-mentions.ts).

import { BotAvatar } from "@/components/bots/bot-avatar";
import { useT } from "@/i18n/provider";
import { cn } from "@/lib/utils";
import type { BotListItem } from "@/services/bots";

export function MentionMenu({
  options,
  active,
  onHover,
  onPick,
}: {
  options: BotListItem[];
  active: number;
  onHover: (i: number) => void;
  onPick: (b: BotListItem) => void;
}) {
  const t = useT("bots");
  if (options.length === 0) return null;
  return (
    <div
      role="listbox"
      aria-label={t("mentionMenuLabel")}
      className="absolute right-0 bottom-full left-0 z-20 mb-2 max-h-72 overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 shadow-lg"
    >
      {options.map((b, i) => (
        <button
          key={b.id}
          type="button"
          role="option"
          aria-selected={i === active}
          onMouseEnter={() => onHover(i)}
          // Keep the focus in the textarea, so typing goes on.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(b)}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left",
            i === active ? "bg-accent" : "hover:bg-accent/60",
          )}
        >
          <BotAvatar shape={b.shape} color={b.color} size={20} />
          <span className="shrink-0 text-[13px] font-medium">{b.name}</span>
          <span className="min-w-0 truncate text-[12px] text-muted-foreground">
            {b.kind === "nexus" ? t("mentionProjectChat") : b.role?.trim() || t("mentionBot")}
          </span>
        </button>
      ))}
    </div>
  );
}
