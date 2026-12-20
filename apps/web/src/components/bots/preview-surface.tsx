"use client";

// The Preview surface of a project chat (spec 39): the app, wherever it runs.
// On this Mac it is a page in the panel — an address bar, shortcuts to the
// URLs of the project's running apps, reload, open outside. In the sandbox it
// is the browser running inside it (spec 23), where `localhost` is the
// sandbox's own: no public tunnel has to be up for it to work.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Laptop, Play, RotateCw } from "lucide-react";

import { useLocalProcesses } from "@/components/bots/local-processes-strip";
import { SandboxBrowserPanel } from "@/components/projects/sandbox-browser";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/provider";
import { isPublicAddress, previewAddress } from "@/lib/preview-frame";
import { cn } from "@/lib/utils";
import type { SandboxSummary } from "@/services/sandbox";
import { openExternal, pageFrameable } from "@/services/updates";

const LAST_KEY = "nexux:preview-last";

function lastAddress(projectId: string): string {
  try {
    return (JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as Record<string, string>)[projectId] ?? "";
  } catch {
    return "";
  }
}

function rememberAddress(projectId: string, url: string) {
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
  // A site that forbids framing leaves the frame blank without a word: ask
  // before showing it, so the panel can say why and offer the way out.
  const refused =
    useQuery({
      queryKey: ["preview-frameable", url],
      queryFn: () => pageFrameable(url),
      enabled: Boolean(url) && isPublicAddress(url),
      staleTime: 5 * 60_000,
    }).data === false;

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
        {url && refused ? (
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
