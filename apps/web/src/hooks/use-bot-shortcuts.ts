"use client";

import { useEffect, useState } from "react";

import { digitOf, isMacLike, modifierGlyph, modifierOf } from "@/lib/bot-shortcuts";

/** Holding the modifier this long shows the numbers; a quick ⌘K or ⌘C never flashes them. */
const SHOW_AFTER_MS = 350;

const mac = () => typeof navigator !== "undefined" && isMacLike(navigator.platform || navigator.userAgent);

/** "⌘" or "Ctrl", for the badges. */
export function useModifierGlyph(): string {
  const [glyph, setGlyph] = useState("⌘");
  useEffect(() => {
    // The platform is only known in the browser; reading it in the first render would not match the server's HTML.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGlyph(modifierGlyph(mac()));
  }, []);
  return glyph;
}

/**
 * True while the shortcut modifier (⌘ / Ctrl) has been held alone for a moment.
 * Any other key, losing focus or letting go puts it away.
 */
export function useModifierHeld(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const key = modifierOf(mac());
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      setHeld(false);
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === key) {
        if (!e.repeat && !timer) timer = setTimeout(() => setHeld(true), SHOW_AFTER_MS);
      } else if (digitOf(e) === null) {
        // Another key with it (⌘K, ⌘C): not looking for the numbers.
        clear();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === key) clear();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      clear();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);
  return held;
}

/** ⌘1–9 / Ctrl+1–9: `open(n)` with the number's place in the inbox. */
export function useBotNumberShortcuts(open: (n: number) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isMac = mac();
      const held = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!held) return;
      const n = digitOf(e);
      if (n === null) return;
      // Off macOS, Ctrl+digit means something to a terminal; leave it there.
      if (!isMac && (e.target as Element | null)?.closest?.(".xterm")) return;
      e.preventDefault();
      open(n);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
}
