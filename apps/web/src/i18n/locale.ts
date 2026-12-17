export const LOCALES = ["en", "es"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** Per viewer, like the appearance settings, but a cookie: the server renders in it, so nothing flips after hydration. */
export const LOCALE_COOKIE = "nexus-locale";

/** Each language named in itself, so whoever cannot read the current one still finds theirs. */
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", es: "Español" };

export function pickLocale(value: string | null | undefined): Locale {
  return (LOCALES as readonly string[]).includes(value ?? "") ? (value as Locale) : DEFAULT_LOCALE;
}
