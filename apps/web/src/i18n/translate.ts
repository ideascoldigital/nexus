import type { ReactNode } from "react";

import { formatMessage, formatRich, type Message, type Tags, type Vars } from "./format";
import type { Locale } from "./locale";
import { MESSAGES, type Messages, type Namespace } from "./messages";

export type Key<N extends Namespace> = keyof Messages[N] & string;

export type Translator<N extends Namespace> = {
  (key: Key<N>, vars?: Vars): string;
  /** For a message with `<tag>…</tag>` parts, each rendered by the matching function. */
  rich: (key: Key<N>, vars: Vars | undefined, tags: Tags) => ReactNode[];
  locale: Locale;
};

/** The translator for one namespace. Outside React (a toast built in a callback, a server route) pass the locale yourself. */
export function translator<N extends Namespace>(locale: Locale, ns: N): Translator<N> {
  const table = MESSAGES[locale][ns] as Record<string, Message>;
  // A key the locale lacks falls back to English rather than showing the key; tsc keeps that from happening.
  const fallback = MESSAGES.en[ns] as Record<string, Message>;
  const get = (key: string): Message => table[key] ?? fallback[key] ?? key;
  const t = ((key: Key<N>, vars?: Vars) => formatMessage(locale, get(key), vars)) as Translator<N>;
  t.rich = (key, vars, tags) => formatRich(locale, get(key), vars, tags);
  t.locale = locale;
  return t;
}
