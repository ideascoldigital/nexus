"use client";

// The integrated browser, outside its panel (D-142): the question a link asks
// ("where do you want it?") and the bridge that lets the chat drive it.
// Both are optional — a link goes to the system's browser until someone says
// otherwise, and nothing is polled outside the desktop app on macOS and Linux.

import { useEffect, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/i18n/provider";
import { browserPrefs, INCOGNITO, type LinkTarget } from "@/lib/browser-prefs";
import { evalNativePreview, hasNativePreview, reloadNativePreview } from "@/lib/native-preview";
import { requestPreview } from "@/lib/preview-requests";

export const LINK_CHOICE_EVENT = "nexux:link-choice";

/**
 * What a click on an outward link does, given the user's setting: true when
 * handled here (opened in the integrated browser, or the question was asked).
 */
export function routeLink(url: string): boolean {
  if (!hasNativePreview()) return false;
  const { links, profile } = browserPrefs.get();
  if (links === "integrated") return requestPreview(url, profile);
  if (links === "ask") {
    window.dispatchEvent(new CustomEvent(LINK_CHOICE_EVENT, { detail: { url } }));
    return true;
  }
  return false;
}

export function LinkChooser({ openOutside }: { openOutside: (url: string) => void }) {
  const t = useT("browser");
  const prefs = useSyncExternalStore(browserPrefs.subscribe, browserPrefs.get, browserPrefs.getServerSnapshot);
  const [url, setUrl] = useState<string | null>(null);
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    const on = (e: Event) => {
      setUrl((e as CustomEvent<{ url: string }>).detail.url);
      setRemember(false);
    };
    window.addEventListener(LINK_CHOICE_EVENT, on);
    return () => window.removeEventListener(LINK_CHOICE_EVENT, on);
  }, []);

  if (!url) return null;
  const host = (() => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  })();
  const choose = (where: "system" | "integrated", profile?: string) => {
    const target = url;
    setUrl(null);
    if (remember) browserPrefs.set({ links: where as LinkTarget, ...(profile !== undefined ? { profile } : {}) });
    if (where === "system" || !requestPreview(target, profile ?? prefs.profile)) openOutside(target);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && setUrl(null)}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("linkTitle")}</DialogTitle>
          <DialogDescription className="break-all font-mono text-[12px]" title={url}>
            {host}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Button variant="outline" onClick={() => choose("system")}>
            {t("linkSystem")}
          </Button>
          <Button onClick={() => choose("integrated", prefs.profile === INCOGNITO ? "" : prefs.profile)}>
            {t("linkIntegrated")}
            {prefs.profile && prefs.profile !== INCOGNITO ? ` · ${prefs.profile}` : ""}
          </Button>
          <Button variant="outline" onClick={() => choose("integrated", INCOGNITO)}>
            {t("linkIncognito")}
          </Button>
          {prefs.profiles
            .filter((p) => p !== prefs.profile)
            .map((p) => (
              <Button key={p} variant="ghost" size="sm" onClick={() => choose("integrated", p)}>
                {t("linkInProfile", { profile: p })}
              </Button>
            ))}
        </div>
        <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          {t("linkRemember")}
        </label>
      </DialogContent>
    </Dialog>
  );
}

type Queued = {
  id: string;
  command:
    | { kind: "open"; url: string; profile?: string }
    | { kind: "script"; script: string }
    | { kind: "reload" }
    | { kind: "status" };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PAGE_STATE = `(async()=>({url:location.href,title:document.title,ready:document.readyState}))()`;

type PageState = { url: string; title: string; ready: string };

/** Run one command from the chat in the integrated browser; the value goes back to it. */
async function execute({ command }: Queued): Promise<unknown> {
  switch (command.kind) {
    case "status":
      try {
        return { open: true, ...((await evalNativePreview(PAGE_STATE, 4000)) as PageState), profile: browserPrefs.get().profile || "default" };
      } catch {
        return { open: false, note: "The Preview panel is not showing a page. Use action open." };
      }
    case "open": {
      if (!requestPreview(command.url, command.profile ?? browserPrefs.get().profile)) {
        throw new Error("No project panel is open in Nexus to show the browser. Open a project's chat first.");
      }
      // The panel opens the tab, the shell makes the window: wait until the
      // new page has loaded (not the one that was there before).
      const wanted = new URL(command.url).host;
      const deadline = Date.now() + 20_000;
      let last: PageState | null = null;
      while (Date.now() < deadline) {
        await sleep(500);
        try {
          last = (await evalNativePreview(PAGE_STATE, 3000)) as PageState;
          if (last.ready === "complete" && new URL(last.url).host === wanted) return last;
        } catch {
          // Not there yet.
        }
      }
      if (last) return { ...last, note: "Still loading, or it redirected elsewhere." };
      throw new Error("The browser did not open. Is the Preview panel visible (not covered by a dialog or menu)?");
    }
    case "script":
      try {
        return await evalNativePreview(command.script);
      } catch (err) {
        throw err instanceof Error ? err : new Error(String(err));
      }
    case "reload":
      await reloadNativePreview();
      return { ok: true };
  }
}

/** Polls Nexus's server for commands the chat queued, and answers them. Desktop app on macOS and Linux only. */
export function BrowserBridge() {
  useEffect(() => {
    if (!hasNativePreview()) return;
    let stopped = false;
    const post = (body: unknown, signal?: AbortSignal) =>
      fetch("/api/browser-control", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    const ctl = new AbortController();
    void (async () => {
      while (!stopped) {
        try {
          const res = await post({ type: "poll" }, ctl.signal);
          if (!res.ok) throw new Error(String(res.status));
          const { command } = (await res.json()) as { command: Queued | null };
          if (!command) continue;
          // Not awaited: the next poll must go out while this one runs.
          void execute(command).then(
            (value) => post({ type: "result", id: command.id, ok: true, value }),
            (err: unknown) => post({ type: "result", id: command.id, ok: false, error: err instanceof Error ? err.message : String(err) }),
          );
        } catch {
          if (!stopped) await sleep(3000);
        }
      }
    })();
    return () => {
      stopped = true;
      ctl.abort();
    };
  }, []);
  return null;
}
