"use client";

import { createContext, useContext } from "react";
import { MessageSquare } from "lucide-react";

import { useT } from "@/i18n/provider";
import { BOT_LINK_SOURCE, botPath, parseBotLink, type BotLink } from "@/lib/bot-handoffs";
import { cn } from "@/lib/utils";

/** Asked of the bots screen, which shows the chat and cancels the event when it does. */
export const OPEN_CHAT_EVENT = "nexux:open-chat";

/** What a link to a chat is called where it shows: its bot's name, and its conversation's. */
export const ChatLinkNames = createContext<(link: BotLink) => string | null>(() => null);

/**
 * A link to a chat or one of its conversations (botLink), shown by the names
 * it points to and opened in this window. Only its ids are used: an older
 * link names the port the desktop app had when it was copied.
 */
export function ChatLink({ href, className }: { href: string; className?: string }) {
  const t = useT("bots");
  const link = parseBotLink(href)!;
  const name = useContext(ChatLinkNames)(link);
  const here = botPath(link);
  return (
    <a
      href={here}
      className={cn(
        "inline-flex items-baseline gap-1 rounded-md bg-current/15 px-1.5 font-medium whitespace-nowrap no-underline hover:bg-current/25",
        className,
      )}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        const ask = new CustomEvent<BotLink>(OPEN_CHAT_EVENT, { detail: link, cancelable: true });
        if (window.dispatchEvent(ask)) window.location.assign(here);
      }}
    >
      <MessageSquare className="h-3 w-3 shrink-0 self-center" />
      {name ?? t("chatLinkUnknown")}
    </a>
  );
}

/** Pieces of text, each as it is or a link to a chat (trailing punctuation kept out). Pure, for tests. */
export function splitChatLinks(text: string): ({ text: string } | { link: string })[] {
  const parts = text.split(new RegExp(`(${BOT_LINK_SOURCE})`, "g"));
  return parts.flatMap((part, i) => {
    const trail = part.match(/[.,;:!?]+$/)?.[0] ?? "";
    const url = trail ? part.slice(0, -trail.length) : part;
    if (i % 2 === 0 || !parseBotLink(url)) return part ? [{ text: part }] : [];
    return trail ? [{ link: url }, { text: trail }] : [{ link: url }];
  });
}

/** Text with its chat links shown as ChatLink, the rest as it is. */
export function WithChatLinks({ text, className }: { text: string; className?: string }) {
  return (
    <>
      {splitChatLinks(text).map((p, i) =>
        "link" in p ? <ChatLink key={i} href={p.link} className={className} /> : <span key={i}>{p.text}</span>,
      )}
    </>
  );
}

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };

/** remark plugin: a bare link to a chat in markdown text becomes a link, so ChatLink shows it. */
export function remarkChatLinks() {
  const walk = (node: MdNode) => {
    if (!node.children || node.type === "link" || node.type === "linkReference") return;
    node.children = node.children.flatMap((c) => {
      if (c.type !== "text" || !c.value) {
        walk(c);
        return [c];
      }
      return splitChatLinks(c.value).map((p) =>
        "link" in p ? { type: "link", url: p.link, children: [{ type: "text", value: p.link }] } : { type: "text", value: p.text },
      );
    });
  };
  return walk;
}
