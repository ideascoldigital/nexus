"use client";

// The Preview surface of a project chat (spec 39): the app, wherever it runs.
// On this Mac it is a page in the panel — an address bar, shortcuts to the
// URLs of the project's running apps, reload, open outside. In the sandbox it
// is the browser running inside it (spec 23), where `localhost` is the
// sandbox's own: no public tunnel has to be up for it to work.

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Laptop, Play, RotateCw } from "lucide-react";

import { useLocalProcesses } from "@/components/bots/local-processes-strip";
import { SandboxBrowserPanel } from "@/components/projects/sandbox-browser";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/provider";
import {
  hasNativePreview,
  hideNativePreview,
  onNativePreviewNavigated,
  reloadNativePreview,
  showNativePreview,
  visiblePanelRect,
} from "@/lib/native-preview";
import { isPublicAddress, previewAddress } from "@/lib/preview-frame";
import { cn } from "@/lib/utils";
import type { SandboxSummary } from "@/services/sandbox";
import { openExternal, pageFrameable } from "@/services/updates";

const LAST_KEY = "nexux:preview-last";

// Only an app of this project comes back on its own. A site somebody looked
// up once is not what the panel is for the next time it opens.
function lastAddress(projectId: string): string {
  try {
    const last = (JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as Record<string, string>)[projectId] ?? "";
    return isPublicAddress(last) ? "" : last;
  } catch {
    return "";
  }
}

function rememberAddress(projectId: string, url: string) {
  if (isPublicAddress(url)) return;
  try {
    const all = JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as Record<string, string>;
    all[projectId] = url;
    localStorage.setItem(LAST_KEY, JSON.stringify(all));
  } catch {
    // Not remembered: the next visit starts from the running apps.
  }
}

export function PreviewSurface({
  projectId,
  sandbox,
  remoteDocker,
  visible,
  preferSandbox = false,
  onOpenProcesses,
}: {
  projectId: string;
  /** The sandbox the panel follows, when one runs. */
  sandbox: SandboxSummary | null;
  remoteDocker?: boolean;
  visible: boolean;
  /** The sandbox is the conversation's own: show it even when apps run on this Mac. */
  preferSandbox?: boolean;
  onOpenProcesses: () => void;
}) {
  const t = useT("botPanel");
  const processes = useLocalProcesses(projectId);
  const apps = (processes.data ?? []).filter((p) => p.running && p.url);
  const running = sandbox?.status === "running";
  // Where it opens: the sandbox when one runs and nothing runs here.
  const [where, setWhere] = useState<"mac" | "sandbox" | null>(null);
  const place = where ?? (running && (preferSandbox || !apps.length) ? "sandbox" : "mac");

  return (
    <div className="flex h-full min-h-0 flex-col">
      {running && (
        <div className="flex shrink-0 gap-1 border-b border-border px-2 py-1.5">
          {(
            [
              { id: "mac", label: t("previewThisMac") },
              { id: "sandbox", label: t("previewSandbox") },
            ] as const
          ).map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => setWhere(o.id)}
              className={cn(
                "rounded-md px-2 py-0.5 text-[11.5px]",
                place === o.id ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {place === "sandbox" && running && sandbox ? (
          <SandboxBrowserPanel
            projectId={projectId}
            sandboxId={sandbox.id}
            provider={sandbox.provider}
            remoteDocker={remoteDocker}
            fill
            autoStart={visible}
          />
        ) : (
          <LocalPreview projectId={projectId} apps={apps.map((p) => ({ label: p.label, url: p.url! }))} onOpenProcesses={onOpenProcesses} />
        )}
      </div>
    </div>
  );
}

function LocalPreview({
  projectId,
  apps,
  onOpenProcesses,
}: {
  projectId: string;
  apps: { label: string; url: string }[];
  onOpenProcesses: () => void;
}) {
  const t = useT("botPanel");
  const [chosen, setChosen] = useState<string>(() => lastAddress(projectId));
  // Nothing chosen yet: the first app that runs is the page.
  const url = chosen || apps[0]?.url || "";
  const [typed, setTyped] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  // The desktop app shows a site in a webview of its own (D-140), which no
  // site can refuse — until the shell says it cannot, and the frame takes over.
  const [native, setNative] = useState(() => hasNativePreview());
  const site = Boolean(url) && isPublicAddress(url);
  // Anywhere else a site that forbids framing leaves the frame blank without
  // a word: ask before showing it, so the panel can say why and offer the way out.
  const refused =
    useQuery({
      queryKey: ["preview-frameable", url],
      queryFn: () => pageFrameable(url),
      enabled: site && !native,
      staleTime: 5 * 60_000,
    }).data === false;
  // A redirect, or a link followed in the webview: the address bar follows.
  const navigated = useCallback(
    (next: string) => {
      setTyped(null);
      setChosen(next);
      rememberAddress(projectId, next);
    },
    [projectId],
  );

  const go = (raw: string) => {
    const next = previewAddress(raw);
    if (!next) return;
    setTyped(null);
    if (next === url) setReloads((n) => n + 1);
    setChosen(next);
    rememberAddress(projectId, next);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <Laptop className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <input
          value={typed ?? url}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && go(typed ?? url)}
          placeholder="localhost:3000"
          className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 font-mono text-[12px] outline-none focus:border-ring"
        />
        <Button size="icon-sm" variant="ghost" className="rounded-md" disabled={!url} onClick={() => setReloads((n) => n + 1)} title={t("previewReload")} aria-label={t("previewReload")}>
          <RotateCw className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          className="rounded-md"
          disabled={!url}
          onClick={() => url && void openExternal(url)}
          title={t("previewOpenInBrowser")}
          aria-label={t("previewOpenInBrowser")}
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
      </div>
      {apps.length > 0 && (
        <div className="flex shrink-0 flex-wrap gap-1 border-b border-border px-2 py-1">
          {apps.map((a) => (
            <button
              key={a.url}
              type="button"
              onClick={() => go(a.url)}
              title={a.url}
              className={cn(
                "rounded-full border px-2 py-0.5 text-[10.5px]",
                a.url === url ? "border-foreground/40 text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {a.label} · {a.url.replace(/^https?:\/\//, "")}
            </button>
          ))}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {site && native ? (
          <NativePage url={url} reloads={reloads} onNavigated={navigated} onUnavailable={() => setNative(false)} />
        ) : url && refused ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-[12.5px] text-muted-foreground">
            <p className="max-w-80">{t("previewRefused", { site: new URL(url).hostname })}</p>
            <Button size="sm" variant="outline" onClick={() => void openExternal(url)}>
              <ExternalLink className="h-3.5 w-3.5" /> {t("previewOpenInBrowser")}
            </Button>
          </div>
        ) : url ? (
          <iframe
            key={`${url}#${reloads}`}
            src={url}
            title={t("previewFrameTitle")}
            className="h-full w-full bg-white"
            // A dev server's page, from this machine: it needs its scripts,
            // forms and popups, and nothing of Nexus's own origin.
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-[12.5px] text-muted-foreground">
            <p className="max-w-72">{t.rich("previewEmpty", undefined, { code: (c) => <code>{c}</code> })}</p>
            <Button size="sm" variant="outline" onClick={onOpenProcesses}>
              <Play className="h-3.5 w-3.5" /> {t("processesTitle")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A site in the shell's own webview: this is only the space it takes. The
 * window is laid over it, follows it as the panel moves or resizes, and leaves
 * whenever the panel is hidden or something of the page is drawn over it.
 */
function NativePage({
  url,
  reloads,
  onNavigated,
  onUnavailable,
}: {
  url: string;
  reloads: number;
  onNavigated: (url: string) => void;
  /** The shell would not open it: fall back to the frame and its notice. */
  onUnavailable: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const unavailable = useRef(onUnavailable);
  useEffect(() => {
    unavailable.current = onUnavailable;
  });

  const seen = useRef(reloads);
  useEffect(() => {
    if (reloads === seen.current) return;
    seen.current = reloads;
    void reloadNativePreview();
  }, [reloads]);

  useEffect(() => onNativePreviewNavigated(onNavigated), [onNavigated]);

  useEffect(() => {
    let last: string | null = null;
    let shown = false;
    let stopped = false;
    // Polled: nothing tells a page that a menu opened over one of its boxes,
    // or that a panel beside it was dragged wider.
    const sync = () => {
      const rect = ref.current ? visiblePanelRect(ref.current) : null;
      const key = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : "";
      if (key === last) return;
      last = key;
      if (!rect) return void hideNativePreview();
      showNativePreview(url, rect).then(
        () => {
          shown = true;
        },
        () => {
          // Refused before it ever showed: this shell has no such window.
          if (shown || stopped) last = null;
          else unavailable.current();
        },
      );
    };
    sync();
    const timer = setInterval(sync, 120);
    return () => {
      stopped = true;
      clearInterval(timer);
      void hideNativePreview();
    };
  }, [url]);

  // Pinned to the panel's box rather than sized in percent: the window goes
  // exactly where this is. Clear of the left edge, where the panel's resize
  // handle lies: under a window it could not be grabbed, and it would read as
  // something of the page drawn over the panel.
  return <div ref={ref} className="absolute inset-y-0 right-0 left-3 bg-background" />;
}
