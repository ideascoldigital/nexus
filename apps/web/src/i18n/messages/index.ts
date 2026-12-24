import type { Locale } from "../locale";
import { en, type Messages } from "./en";
import { es } from "./es";

export type { Messages, Namespace } from "./en";

export const MESSAGES: Record<Locale, Messages> = { en, es };
