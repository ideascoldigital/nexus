"use client";

// The Preview surface of a project chat (spec 39): the app, wherever it runs.
// On this Mac it is a page in the panel — an address bar, shortcuts to the
// URLs of the project's running apps, reload, open outside. In the sandbox it
// is the browser running inside it (spec 23), where `localhost` is the
// sandbox's own: no public tunnel has to be up for it to work.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ExternalLink, Laptop, Play, RotateCw, UserRound, VenetianMask, X } from "lucide-react";

import { useLocalProcesses } from "@/components/bots/local-processes-strip";
import { SandboxBrowserPanel } from "@/components/projects/sandbox-browser";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/i18n/provider";
import {
  closeNativePreview,
  hasNativePreview,
  hideNativePreview,
  onNativePreviewNavigated,
  panelPlace,
  reloadNativePreview,
  showNativePreview,
  snapshotNativePreview,
} from "@/lib/native-preview";
import { addProfile, browserPrefs, cleanProfileName, DEFAULT_PROFILE, INCOGNITO, removeProfile, type LinkTarget } from "@/lib/browser-prefs";
import { isPublicAddress, previewAddress, sameLocalAddress } from "@/lib/preview-frame";
import { previewRequests } from "@/lib/preview-requests";
import { cn } from "@/lib/utils";
import type { SandboxSummary } from "@/services/sandbox";
import { openExternal, pageFrameable } from "@/services/updates";

const LAST_KEY = "nexux:preview-last";

const tabKey = (projectId: string, instance: string) => `${projectId}#${instance}`;

// While Nexus is open each tab keeps whatever page it was on, a site too:
// switching conversations remounts the panel, and that is not "the next time
// it opens". Gone with the app.
const sessionAddress = new Map<string, string>();

// Only an app of this project comes back on its own. A site somebody looked
// up once is not what the panel is for the next time it opens. Each tab has
// its own; a new tab starts where the project's last one was.
function lastAddress(projectId: string, instance: string): string {
  const now = sessionAddress.get(tabKey(projectId, instance));
  if (now) return now;
  try {
    const all = JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as Record<string, string>;
    const last = all[tabKey(projectId, instance)] ?? all[projectId] ?? "";
    return isPublicAddress(last) ? "" : last;
  } catch {
    return "";
  }
}

function rememberAddress(projectId: string, instance: string, url: string) {
  sessionAddress.set(tabKey(projectId, instance), url);
  if (isPublicAddress(url)) return;
  try {
    const all = JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as Record<string, string>;
    all[projectId] = url;
    all[tabKey(projectId, instance)] = url;
    localStorage.setItem(LAST_KEY, JSON.stringify(all));
  } catch {
    // Not remembered: the next visit starts from the running apps.
  }
}

/** A Preview tab was closed: its address is not kept, and its windows close. */
export function forgetPreviewTab(projectId: string, instance: string) {
  void closeNativePreview(instance);
  sessionAddress.delete(tabKey(projectId, instance));
  try {
    const all = JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as Record<string, string>;
    if (!(tabKey(projectId, instance) in all)) return;
    delete all[tabKey(projectId, instance)];
    localStorage.setItem(LAST_KEY, JSON.stringify(all));
  } catch {
    // Nothing to forget.
  }
}

/** The last request this panel took: a request is not applied twice, nor on a later mount. */
let lastTaken = 0;

export function PreviewSurface({
  projectId,
  instance,
  sandbox,
  remoteDocker,
  visible,
  preferSandbox = false,
  onOpenProcesses,
}: {
  projectId: string;
  /** This tab's id: each Preview tab has its own page, profile and window (D-156). */
  instance: string;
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
  // A phone's stream is the Devices tab's (spec 45), not an app to preview.
  const apps = (processes.data ?? []).filter((p) => p.running && p.url && !p.repo.startsWith("device:"));
  const deviceStreams = (processes.data ?? []).filter((p) => p.running && p.url && p.repo.startsWith("device:")).map((p) => p.url!);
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
          <LocalPreview
            projectId={projectId}
            instance={instance}
            apps={apps.map((p) => ({ label: p.label, url: p.url! }))}
            deviceStreams={deviceStreams}
            onOpenProcesses={onOpenProcesses}
          />
        )}
      </div>
    </div>
  );
}

function LocalPreview({
  projectId,
  instance,
  apps,
  deviceStreams,
  onOpenProcesses,
}: {
  projectId: string;
  instance: string;
  apps: { label: string; url: string }[];
  /** The phones' streams running now (spec 45): the Devices tab's, never where a tab starts. */
  deviceStreams: string[];
  onOpenProcesses: () => void;
}) {
  const t = useT("botPanel");
  const [chosen, setChosen] = useState<string>(() => lastAddress(projectId, instance));
  // Picked here, not just remembered from an earlier visit.
  const [picked, setPicked] = useState(false);
  // A remembered address that is a phone's stream (opened here before the
  // Devices tab existed) is not where a tab starts.
  const remembered = !picked && chosen && deviceStreams.some((d) => sameLocalAddress(d, chosen)) ? "" : chosen;
  // Nothing chosen yet: the first app that runs is the page.
  const url = remembered || apps[0]?.url || "";
  const [typed, setTyped] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  // The desktop app shows a site in a webview of its own (D-140), which no
  // site can refuse — until the shell says it cannot, and the frame takes over.
  const [native, setNative] = useState(() => hasNativePreview());
  const prefs = useSyncExternalStore(browserPrefs.subscribe, browserPrefs.get, browserPrefs.getServerSnapshot);
  // Whose cookies this tab browses with: its own, so two tabs can be signed in
  // as two people. A new tab starts with the one picked last.
  const [profile, setProfile] = useState(() => browserPrefs.get().profile);
  const pickProfile = (p: string) => {
    setProfile(p);
    browserPrefs.set({ profile: p });
  };
  /** Naming a new profile, in the bar where the address was. */
  const [naming, setNaming] = useState(false);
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
      setPicked(true);
      setChosen(next);
      rememberAddress(projectId, instance, next);
    },
    [projectId, instance],
  );

  const go = (raw: string) => {
    const next = previewAddress(raw);
    if (!next) return;
    setTyped(null);
    if (next === url) setReloads((n) => n + 1);
    setPicked(true);
    setChosen(next);
    rememberAddress(projectId, instance, next);
  };

  // Asked from outside (a link the user sent here, or the chat driving the
  // browser): go there, in the profile it names. Each request once, and only
  // in the tab the panel picked for it.
  const asked = useSyncExternalStore(previewRequests.subscribe, previewRequests.get, () => null);
  const request = asked && (asked.target ?? "") === instance ? asked : null;
  const [taken, setTaken] = useState(lastTaken);
  if (request && request.nonce > taken) {
    setTaken(request.nonce);
    go(request.url);
    if (request.profile !== undefined) {
      const named = request.profile === DEFAULT_PROFILE || request.profile === INCOGNITO ? request.profile : cleanProfileName(request.profile);
      if (named !== null) setProfile(named);
    }
  }
  // The profile it named is also the one the next tab starts with.
  useEffect(() => {
    if (!request || request.nonce <= lastTaken) return;
    lastTaken = request.nonce;
    if (request.profile === undefined) return;
    if (request.profile === DEFAULT_PROFILE || request.profile === INCOGNITO) browserPrefs.set({ profile: request.profile });
    else addProfile(request.profile);
  }, [request]);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <Laptop className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        {naming ? (
          // In the bar, not over the page: the site's window lies on top of
          // anything drawn there, and would hide the field.
          <NewProfileField
            onMade={(made) => {
              setNaming(false);
              pickProfile(made);
            }}
            onCancel={() => setNaming(false)}
          />
        ) : (
          <input
            value={typed ?? url}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && go(typed ?? url)}
            placeholder="localhost:3000"
            className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 font-mono text-[12px] outline-none focus:border-ring"
          />
        )}
        {native && <ProfileMenu prefs={prefs} profile={profile} onPick={pickProfile} onNew={() => setNaming(true)} />}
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
        {/* Every address, a dev server's too, opens in the shell's webview
            when there is one: there it has profiles and the chat can drive it
            (nexux_browser), which a frame in this page cannot offer. */}
        {url && native ? (
          <NativePage url={url} instance={instance} profile={profile} reloads={reloads} onNavigated={navigated} onUnavailable={() => setNative(false)} />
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
export function NativePage({
  url,
  instance,
  profile,
  reloads,
  onNavigated,
  onUnavailable,
}: {
  url: string;
  /** The tab whose window this is. */
  instance: string;
  /** "" the app's own cookies, "incognito", or a profile's name. */
  profile: string;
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
    void reloadNativePreview(instance);
  }, [reloads, instance]);

  useEffect(() => onNativePreviewNavigated(instance, onNavigated), [instance, onNavigated]);

  // A picture of the page, shown in the window's place while it steps aside
  // for a menu of Nexus: the menu shows, and the page does not blink out.
  const [shot, setShot] = useState<string | null>(null);

  useEffect(() => {
    let last: string | null = null;
    let shown = false;
    let stopped = false;
    // Polled: nothing tells a page that a menu opened over one of its boxes,
    // or that a panel beside it was dragged wider.
    const sync = () => {
      const { rect, covered } = ref.current ? panelPlace(ref.current) : { rect: null, covered: false };
      const key = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : covered ? "covered" : "";
      if (key === last) return;
      last = key;
      if (!rect) {
        // Pictured first, then taken away: the calls run in that order.
        if (covered && shown) {
          snapshotNativePreview(instance).then(
            (src) => {
              if (!stopped && last === "covered") setShot(src);
            },
            () => undefined,
          );
        }
        return void hideNativePreview(instance);
      }
      showNativePreview(url, rect, profile, instance).then(
        () => {
          shown = true;
          if (!stopped) setShot(null);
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
      setShot(null);
      void hideNativePreview(instance);
    };
  }, [url, profile, instance]);

  // Pinned to the panel's box rather than sized in percent: the window goes
  // exactly where this is. Clear of the left edge, where the panel's resize
  // handle lies: under a window it could not be grabbed, and it would read as
  // something of the page drawn over the panel.
  return (
    <div ref={ref} className="absolute inset-y-0 right-0 left-3 overflow-hidden bg-background">
      {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL from the shell, nothing to optimise */}
      {shot && <img src={shot} alt="" draggable={false} className="pointer-events-none h-full w-full object-cover object-top-left select-none" />}
    </div>
  );
}

/**
 * Whose cookies the page browses with, and what a link out of Nexus does.
 * Optional both ways: the first is the app's own store, the second the
 * system's browser, until someone picks otherwise.
 */
function ProfileMenu({
  prefs,
  profile,
  onPick,
  onNew,
}: {
  prefs: ReturnType<typeof browserPrefs.get>;
  /** This tab's. */
  profile: string;
  onPick: (profile: string) => void;
  /** "New profile…": the bar asks for its name. */
  onNew: () => void;
}) {
  const t = useT("browser");
  const incognito = profile === INCOGNITO;
  const label = incognito ? t("incognito") : profile || t("profileDefault");
  const links: { id: LinkTarget; label: string }[] = [
    { id: "system", label: t("linksSystem") },
    { id: "ask", label: t("linksAsk") },
    { id: "integrated", label: t("linksIntegrated") },
  ];
  return (
    <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              className={cn("rounded-md", incognito && "text-foreground")}
              title={t("profileTitle", { profile: label })}
              aria-label={t("profileTitle", { profile: label })}
            />
          }
        >
          {incognito ? <VenetianMask className="h-3.5 w-3.5" /> : <UserRound className="h-3.5 w-3.5" />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {/* A label belongs to a group: outside one, opening the menu throws. */}
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("profilesLabel")}</DropdownMenuLabel>
            {[DEFAULT_PROFILE, ...prefs.profiles].map((p) => (
              <DropdownMenuItem key={p || "default"} onClick={() => onPick(p)}>
                <span className="min-w-0 flex-1 truncate">{p || t("profileDefault")}</span>
                {profile === p && <Check className="h-3.5 w-3.5" />}
                {p && profile !== p && (
                  <button
                    type="button"
                    className="text-[10.5px] text-muted-foreground hover:text-foreground"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeProfile(p);
                    }}
                  >
                    {t("profileForget")}
                  </button>
                )}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onClick={() => onPick(INCOGNITO)}>
              <VenetianMask className="h-3.5 w-3.5" />
              <span className="min-w-0 flex-1 truncate">{t("incognito")}</span>
              {incognito && <Check className="h-3.5 w-3.5" />}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onNew}>{t("profileNew")}</DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("linksLabel")}</DropdownMenuLabel>
            {links.map((l) => (
              <DropdownMenuItem key={l.id} onClick={() => browserPrefs.set({ links: l.id })}>
                <span className="min-w-0 flex-1 truncate">{l.label}</span>
                {prefs.links === l.id && <Check className="h-3.5 w-3.5" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A new profile's name, typed in the bar; Enter makes it, Escape leaves. */
function NewProfileField({ onMade, onCancel }: { onMade: (profile: string) => void; onCancel: () => void }) {
  const t = useT("browser");
  const [name, setName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // The menu it came from hands focus back to its button as it closes: take
  // it after that, or typing would go nowhere.
  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 80);
    return () => clearTimeout(timer);
  }, []);
  return (
    <form
      className="flex min-w-0 flex-1 gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        const made = addProfile(name);
        if (made) onMade(made);
      }}
    >
      <input
        ref={input}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
        placeholder={t("profileNamePlaceholder")}
        className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 text-[12px] outline-none focus:border-ring"
      />
      <Button type="submit" size="sm" variant="outline" disabled={!name.trim()}>
        {t("profileCreate")}
      </Button>
      <Button type="button" size="icon-sm" variant="ghost" className="rounded-md" onClick={onCancel} aria-label={t("profileCancel")} title={t("profileCancel")}>
        <X className="h-3.5 w-3.5" />
      </Button>
    </form>
  );
}
