"use client";

// Outward links inside the desktop app: there is no tab for them, so the page
// hands them to the system browser. See lib/external-links.

import { useEffect } from "react";

import { toast } from "@/hooks/use-toast";
import { installExternalLinkBridge, LINK_FAILED_EVENT } from "@/lib/external-links";

export function ExternalLinks() {
  useEffect(() => installExternalLinkBridge(), []);
  // A link that could not be opened says so, with the URL to copy by hand.
  useEffect(() => {
    const onFailed = (e: Event) => {
      const { url, error } = (e as CustomEvent<{ url: string; error: string }>).detail;
      toast({ title: "Could not open the link", description: `${url} — ${error}`, variant: "destructive" });
    };
    window.addEventListener(LINK_FAILED_EVENT, onFailed);
    return () => window.removeEventListener(LINK_FAILED_EVENT, onFailed);
  }, []);
  return null;
}
