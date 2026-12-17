"use client";

// Whether this feature's sandbox run ends in a pull request. Three states, not
// a checkbox: "inherit" keeps the feature tied to the project's sandbox policy
// (Sandbox settings → Create PR), so changing that default moves every
// inheriting feature with it. "Always"/"Never" pin this one feature.

import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/i18n/provider";
import type { FeaturePrMode } from "@/types";

const PR_MODES: FeaturePrMode[] = ["inherit", "always", "never"];

const PR_MODE_LABEL_KEYS = {
  inherit: "prModeInherit",
  always: "prModeAlways",
  never: "prModeNever",
} as const;

const PR_MODE_HINT_KEYS = {
  inherit: "prModeInheritHint",
  always: "prModeAlwaysHint",
  never: "prModeNeverHint",
} as const;

export function PrModeField({
  value,
  onChange,
  id = "feature-pr-mode",
}: {
  value: FeaturePrMode;
  onChange: (mode: FeaturePrMode) => void;
  id?: string;
}) {
  const t = useT("features");
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{t("prModeLabel")}</Label>
      <Select
        value={value}
        onValueChange={(val) => onChange(val as FeaturePrMode)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PR_MODES.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {t(PR_MODE_LABEL_KEYS[mode])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-[10px] text-muted-foreground">{t(PR_MODE_HINT_KEYS[value])}</p>
    </div>
  );
}
