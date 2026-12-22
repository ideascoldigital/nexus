"use client";

import type { ReactNode } from "react";

import { BOT_LINK_SOURCE, botLink, parseBotLink, type BotLink } from "@/lib/bot-handoffs";

/** Asked of the bots screen, which shows the chat and cancels the event when it does. */
export const OPEN_CHAT_EVENT = "nexux:open-chat";

/**
 * A link to a chat or one of its conversations (botLink), opened in this
 * window. The desktop app binds a new port each launch, so a link copied
 * before a restart names a dead origin: only its ids are used here.
 */
export function ChatLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const link = parseBotLink(href)!;
  const here = botLink("", link.botId, link.conversationId);
  return (
    <a
      href={here}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        const ask = new CustomEvent<BotLink>(OPEN_CHAT_EVENT, { detail: link, cancelable: true });
        if (window.dispatchEvent(ask)) window.location.assign(here);
      }}
    >
      {children}
    </a>
  );
}

/** Text with its chat links clickable, the rest as it is. */
export function WithChatLinks({ text, className }: { text: string; className?: string }) {
  const parts = text.split(new RegExp(`(${BOT_LINK_SOURCE})`, "g"));
  return (
    <>
      {parts.map((part, i) => {
        const trail = part.match(/[.,;:!?]+$/)?.[0] ?? "";
        const url = trail ? part.slice(0, -trail.length) : part;
        return i % 2 === 1 && parseBotLink(url) ? (
          <span key={i}>
            <ChatLink href={url} className={className}>
              {url}
            </ChatLink>
            {trail}
          </span>
        ) : (
          part
        );
      })}
    </>
  );
}
