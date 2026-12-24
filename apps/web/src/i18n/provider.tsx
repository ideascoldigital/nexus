"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { LOCALE_COOKIE, type Locale } from "./locale";
import type { Namespace } from "./messages";
import { translator, type Translator } from "./translate";

type LocaleState = { locale: Locale; setLocale: (next: Locale) => void };

const LocaleContext = createContext<LocaleState | null>(null);

export function I18nProvider({ locale: initial, children }: { locale: Locale; children: ReactNode }) {
  const router = useRouter();
  const [locale, setState] = useState(initial);
  const setLocale = useCallback(
    (next: Locale) => {
      document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      document.documentElement.lang = next;
      setState(next);
      // The client components switch from the state; the server ones need a new render.
      router.refresh();
    },
    [router],
  );
  const value = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

function useLocaleState(): LocaleState {
  const state = useContext(LocaleContext);
  if (!state) throw new Error("I18nProvider is missing above this component");
  return state;
}

export function useLocale(): Locale {
  return useLocaleState().locale;
}

export function useSetLocale(): (next: Locale) => void {
  return useLocaleState().setLocale;
}

/** `const t = useT("bots"); t("send")`, `t("touches", { count })`, `t.rich("hint", undefined, { b: (c) => <b>{c}</b> })`. */
export function useT<N extends Namespace>(ns: N): Translator<N> {
  const locale = useLocale();
  return useMemo(() => translator(locale, ns), [locale, ns]);
}
