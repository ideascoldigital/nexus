import { cookies } from "next/headers";

import { LOCALE_COOKIE, pickLocale, type Locale } from "./locale";
import type { Namespace } from "./messages";
import { translator, type Translator } from "./translate";

export async function getLocale(): Promise<Locale> {
  return pickLocale((await cookies()).get(LOCALE_COOKIE)?.value);
}

export async function getT<N extends Namespace>(ns: N): Promise<Translator<N>> {
  return translator(await getLocale(), ns);
}
