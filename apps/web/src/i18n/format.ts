import { createElement, Fragment, type ReactNode } from "react";

/** A message that changes with a number: `#` stands for the number. */
export type Plural = { one: string; other: string; many?: string; zero?: string };
export type Message = string | Plural;
export type Vars = Record<string, string | number>;
export type Tags = Record<string, (chunks: ReactNode) => ReactNode>;

function isPlural(m: Message): m is Plural {
  return typeof m === "object" && m !== null && "other" in m;
}

/**
 * `{name}` takes vars.name; a Plural picks its form by vars.count. A missing
 * var is left as written, so a slip shows up on screen instead of as "undefined".
 */
export function formatMessage(locale: string, message: Message, vars?: Vars): string {
  let text: string;
  if (isPlural(message)) {
    const count = Number(vars?.count ?? 0);
    const form = new Intl.PluralRules(locale).select(count) as keyof Plural;
    text = (count === 0 ? message.zero : undefined) ?? message[form] ?? message.other;
    text = text.replace(/#/g, new Intl.NumberFormat(locale).format(count));
  } else {
    text = message;
  }
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/** Like formatMessage, with `<b>…</b>`-style tags handed to the caller to render. Tags do not nest. */
export function formatRich(locale: string, message: Message, vars: Vars | undefined, tags: Tags): ReactNode[] {
  const text = formatMessage(locale, message, vars);
  const out: ReactNode[] = [];
  const re = /<(\w+)>([\s\S]*?)<\/\1>/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const render = tags[m[1]!];
    out.push(createElement(Fragment, { key: m.index }, render ? render(m[2]) : m[2]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
