import { CreditCard, KeyRound, UserRound, Variable } from "lucide-react";

import type { Key, Translator } from "@/i18n/translate";
import type { VaultType } from "@/lib/vault-items";

export const VAULT_TYPE_META: Record<VaultType, { icon: typeof KeyRound }> = {
  login: { icon: KeyRound },
  secret: { icon: Variable },
  card: { icon: CreditCard },
  contact: { icon: UserRound },
};

type TextKeys = { label: Key<"settings">; plural: Key<"settings">; blurb: Key<"settings">; create: Key<"settings">; save: Key<"settings"> };

const TEXT: Record<VaultType, TextKeys> = {
  login: { label: "vaultMetaLogin", plural: "vaultMetaLogins", blurb: "vaultMetaLoginBlurb", create: "vaultMetaLoginNew", save: "vaultMetaLoginSave" },
  secret: { label: "vaultMetaSecret", plural: "vaultMetaSecrets", blurb: "vaultMetaSecretBlurb", create: "vaultMetaSecretNew", save: "vaultMetaSecretSave" },
  card: { label: "vaultMetaCard", plural: "vaultMetaCards", blurb: "vaultMetaCardBlurb", create: "vaultMetaCardNew", save: "vaultMetaCardSave" },
  contact: { label: "vaultMetaContact", plural: "vaultMetaContacts", blurb: "vaultMetaContactBlurb", create: "vaultMetaContactNew", save: "vaultMetaContactSave" },
};

export function vaultTypeText(t: Translator<"settings">, type: VaultType) {
  const k = TEXT[type];
  return { label: t(k.label), plural: t(k.plural), blurb: t(k.blurb), create: t(k.create), save: t(k.save) };
}
