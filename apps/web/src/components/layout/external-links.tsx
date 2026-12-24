"use client";

// Outward links inside the desktop app: there is no tab for them, so the page
// hands them to the system browser. See lib/external-links.

import { useEffect } from "react";

import { toast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/provider";
import { translator } from "@/i18n/translate";
import { BrowserBridge, LinkChooser, routeLink } from "@/components/layout/browser-control";
import { installExternalLinkBridge, LINK_FAILED_EVENT, openOutside } from "@/lib/external-links";

export function ExternalLinks() {
  const locale = useLocale();
  // The desktop app is known by the shell's IPC or, when the webview does not
  // inject it, by the server: /api/version says native.
  useEffect(() => {
    let uninstall = installExternalLinkBridge({ intercept: routeLink });
    let cancelled = false;
    void fetch("/api/version")
      .then((r) => (r.ok ? (r.json() as Promise<{ native?: boolean }>) : null))
      .then((v) => {
        if (cancelled || !v?.native) return;
        uninstall();
        uninstall = installExternalLinkBridge({ native: true, intercept: routeLink });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      uninstall();
    };
  }, []);
  // A link that could not be opened says so, with the URL to copy by hand.
  useEffect(() => {
    const onFailed = (e: Event) => {
      const { url, error } = (e as CustomEvent<{ url: string; error: string }>).detail;
      const t = translator(locale, "layout");
      toast({ title: t("linkOpenFailed"), description: `${url} — ${error}`, variant: "destructive" });
    };
    window.addEventListener(LINK_FAILED_EVENT, onFailed);
    return () => window.removeEventListener(LINK_FAILED_EVENT, onFailed);
  }, [locale]);
  // Where a link goes is the user's say (Preview's profile menu, or a question
  // on each link); the integrated browser and its remote control sit beside it.
  return (
    <>
      <LinkChooser
        openOutside={(url) =>
          void openOutside(url, (window as unknown as { __TAURI_INTERNALS__?: { invoke: (c: string, a?: Record<string, unknown>) => Promise<unknown> } }).__TAURI_INTERNALS__?.invoke ?? null)
        }
      />
      <BrowserBridge />
    </>
  );
}
