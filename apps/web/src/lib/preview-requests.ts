// Asking the Preview panel to go somewhere, from outside it (D-142): a link
// the user chose to open in the integrated browser, or the chat driving it.
// The panel may not be open yet, so a request waits here until the panel's page
// takes it.

import { INCOGNITO } from "@/lib/browser-prefs";

export type PreviewRequest = {
  /** Counts up: a second request for the same address still counts. */
  nonce: number;
  url: string;
  /** "" the default profile, "incognito", or a name; undefined keeps the panel's own. */
  profile?: string;
};

let current: PreviewRequest | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

export const previewRequests = {
  get: () => current,
  subscribe(onChange: () => void) {
    listeners.add(onChange);
    return () => void listeners.delete(onChange);
  },
};

/**
 * Ask for the integrated browser to open `url`. False when no project panel is
 * on screen to take it (the caller falls back to the system's browser).
 */
export function requestPreview(url: string, profile?: string): boolean {
  const request = { nonce: ++nonce, url, profile };
  let claimed = false;
  // The project's panel listens for this one, to open its Preview tab.
  window.dispatchEvent(new CustomEvent<PreviewClaim>(OPEN_PREVIEW_EVENT, { detail: { request, claim: () => (claimed = true) } }));
  if (!claimed) return false;
  current = request;
  listeners.forEach((l) => l());
  return true;
}

export type PreviewClaim = { request: PreviewRequest; claim: () => void };

export const OPEN_PREVIEW_EVENT = "nexux:open-preview";

export const isIncognito = (profile: string | undefined) => profile === INCOGNITO;
