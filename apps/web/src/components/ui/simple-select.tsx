"use client";

// One styled dropdown for the whole app, in place of the browser's <select>:
// the same look as the shadcn Select (it is that Select), a list that opens
// under the field and scrolls instead of filling the screen, and a plain
// value/options API so a native <select> swaps for it line for line.

import * as React from "react";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export type SimpleOption = {
  value: string;
  label: string;
  /** A second line, muted (a voice's accent, a repo's owner). */
  description?: string;
  disabled?: boolean;
};

/** The empty choice ("none", "default"): base-ui needs a real value for it. */
const NONE = "__none__";

export function SimpleSelect({
  value,
  onChange,
  options,
  placeholder,
  emptyLabel,
  disabled,
  className,
  size = "default",
  id,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SimpleOption[];
  /** Shown when nothing is chosen and there is no empty choice. */
  placeholder?: string;
  /** Adds a first choice that means "none" / "default" (the value ""), with this label. */
  emptyLabel?: string;
  disabled?: boolean;
  /** For the trigger: width and the like. Full width by default. */
  className?: string;
  size?: "sm" | "default";
  id?: string;
  "aria-label"?: string;
}) {
  const all = React.useMemo(
    () => (emptyLabel !== undefined ? [{ value: NONE, label: emptyLabel }, ...options] : options),
    [emptyLabel, options],
  );
  const current = value === "" && emptyLabel !== undefined ? NONE : value;
  const items = React.useMemo(() => all.map((o) => ({ value: o.value, label: o.label })), [all]);
  return (
    <Select
      value={current === "" ? null : current}
      onValueChange={(v) => onChange(v === NONE || v === null ? "" : String(v))}
      items={items}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        size={size}
        // The default size lines up with the app's text fields (36px).
        className={cn("w-full min-w-0 data-[size=default]:h-9 sm:data-[size=default]:h-9", className)}
      >
        <SelectValue placeholder={placeholder} className="min-w-0 truncate" />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
        {all.map((o) => (
          <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
            {o.description ? (
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{o.label}</span>
                <span className="truncate text-[11.5px] text-muted-foreground">{o.description}</span>
              </span>
            ) : (
              <span className="truncate">{o.label}</span>
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
