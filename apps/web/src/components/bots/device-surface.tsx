"use client";

// The Devices surface of a project chat (spec 45): the phones on this Mac.
// A narrow list of the simulators on the left; the one picked fills the rest,
// in the integrated browser (D-140) with no address bar — serve-sim's page,
// locked to that device, so it reads as a phone and not as a web page. The
// chat acts on the same phone with nexux_device; its `show` is followed here.

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AppWindow, Circle, Download, FolderOpen, Loader2, Moon, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Power, RotateCw, Smartphone, Square, Sun, Tablet, X } from "lucide-react";

import { NativePage } from "@/components/bots/preview-surface";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useT } from "@/i18n/provider";
import { hasNativePreview } from "@/lib/native-preview";
import { cn } from "@/lib/utils";

type DeviceRow = {
  udid: string;
  name: string;
  os: string;
  state: "booted" | "booting" | "shutdown" | "other";
  kind: "iphone" | "ipad" | "other";
  streamUrl: string | null;
  /** The chat acted on it a moment ago. */
  inUse: boolean;
  /** A clip is being recorded (by the user or the chat). */
  recording: boolean;
};

type Overview = {
  supported: boolean;
  reason?: string;
  missing?: "platform" | "xcode";
  needsRuntime: boolean;
  canStream: boolean;
  devices: DeviceRow[];
  shown: string | null;
};

const json = { "content-type": "application/json" };

async function post(projectId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(`/api/projects/${projectId}/devices`, { method: "POST", headers: json, body: JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof out.error === "string" ? out.error : `HTTP ${res.status}`);
  return out;
}

/** The device picked last in this tab, so it comes back on the next visit. */
const pickedKey = (projectId: string) => `nexux:devices-picked:${projectId}`;

export function DeviceSurface({ projectId, instance, visible }: { projectId: string; instance: string; visible: boolean }) {
  const t = useT("botPanel");
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["devices", projectId],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/devices`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as Overview;
    },
    enabled: visible,
    refetchInterval: visible ? 3000 : false,
  });

  const [picked, setPicked] = useState<string | null>(() => {
    try {
      return localStorage.getItem(pickedKey(projectId));
    } catch {
      return null;
    }
  });
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [native, setNative] = useState(() => hasNativePreview());

  /** Devices whose stream this tab already asked for, so a failed one is not asked for again and again. */
  const revived = useRef(new Set<string>());
  const show = useCallback(
    async (udid: string) => {
      revived.current.add(udid);
      setPicked(udid);
      setError(null);
      try {
        localStorage.setItem(pickedKey(projectId), udid);
      } catch {
        // Not remembered: the next visit starts from the list.
      }
      setStarting(udid);
      try {
        await post(projectId, { action: "show", device: udid });
        await qc.invalidateQueries({ queryKey: ["devices", projectId] });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setStarting(null);
      }
    },
    [projectId, qc],
  );

  // The chat showed a device (nexux_device show): this tab follows it.
  const [followed, setFollowed] = useState<string | null>(null);
  if (data?.shown && data.shown !== followed) {
    setFollowed(data.shown);
    if (data.shown !== picked) {
      setPicked(data.shown);
      setError(null);
    }
  }

  const current = data?.devices.find((d) => d.udid === picked) ?? null;
  // Picked before, its stream gone (Nexus restarted, it was stopped): start it
  // again, once per device while this tab lives. Nexus starts one at a time.
  // One that is off stays off until asked: shut down here or by the chat, it is not turned on again.
  const needsStream = Boolean(visible && current && current.state !== "shutdown" && !current.streamUrl && !error && data?.canStream);
  useEffect(() => {
    if (!needsStream || !current || revived.current.has(current.udid)) return;
    revived.current.add(current.udid);
    post(projectId, { action: "show", device: current.udid }).then(
      () => qc.invalidateQueries({ queryKey: ["devices", projectId] }),
      (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
    );
  }, [needsStream, current, projectId, qc]);

  // A button that failed (open in Simulator, record, appearance…): said in a bar,
  // the phone stays on screen. `error` is only for a phone that cannot be shown.
  const [failed, setFailed] = useState<string | null>(null);
  const act = async (body: Record<string, unknown>) => {
    setFailed(null);
    try {
      await post(projectId, body);
      await qc.invalidateQueries({ queryKey: ["devices", projectId] });
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
    }
  };

  // The phone being shut down: said as such, not as one starting.
  const [stopping, setStopping] = useState<string | null>(null);
  const shutDown = async (udid: string) => {
    setStopping(udid);
    try {
      await act({ action: "shutdown", device: udid });
    } finally {
      setStopping(null);
    }
  };

  // The clip just recorded, offered until dismissed.
  const [clip, setClip] = useState<string | null>(null);
  const [recordBusy, setRecordBusy] = useState(false);
  const record = async (udid: string, value: "start" | "stop") => {
    setFailed(null);
    setRecordBusy(true);
    try {
      const out = await post(projectId, { action: "record", device: udid, value });
      if (value === "stop" && typeof out.file === "string") setClip(out.file);
      await qc.invalidateQueries({ queryKey: ["devices", projectId] });
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setRecordBusy(false);
    }
  };

  const groups: { label: string; devices: DeviceRow[] }[] = [];
  for (const d of data?.devices ?? []) {
    const g = groups.find((x) => x.label === d.os);
    if (g) g.devices.push(d);
    else groups.push({ label: d.os, devices: [d] });
  }

  return (
    <div className="flex h-full min-h-0">
      <aside className={cn("flex shrink-0 flex-col border-r border-border", folded ? "w-10" : "w-56")}>
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-1.5">
          {!folded && <span className="flex-1 truncate px-1 text-[11.5px] font-medium text-muted-foreground">{t("surfaceDevices")}</span>}
          <Button
            size="icon-sm"
            variant="ghost"
            className="rounded-md"
            onClick={() => setFolded((f) => !f)}
            title={folded ? t("devicesUnfold") : t("devicesFold")}
            aria-label={folded ? t("devicesUnfold") : t("devicesFold")}
          >
            {folded ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {isLoading && !data && <Loader2 className="mx-auto mt-4 h-4 w-4 animate-spin text-muted-foreground" />}
          {data?.supported && data.devices.length === 0 && !folded && <p className="px-3 py-2 text-[11.5px] text-muted-foreground">{t("devicesNone")}</p>}
          {groups.map((g) => (
            <div key={g.label} className="mb-1">
              {!folded && <p className="px-3 pt-2 pb-1 text-[10.5px] font-medium tracking-wide text-muted-foreground uppercase">{g.label}</p>}
              {g.devices.map((d) => {
                const Icon = d.kind === "ipad" ? Tablet : Smartphone;
                const on = d.state === "booted" || d.state === "booting";
                const inUse = d.inUse;
                return (
                  <div
                    key={d.udid}
                    className={cn(
                      "group flex items-center gap-1 rounded-md px-1.5",
                      folded ? "mx-1 justify-center" : "mx-1.5",
                      d.udid === picked ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => void show(d.udid)}
                      title={`${d.name} · ${d.os}`}
                      className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-[12.5px]"
                    >
                      <span className="relative shrink-0">
                        <Icon className="h-4 w-4" />
                        <span
                          className={cn(
                            "absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full ring-2 ring-background",
                            inUse ? "bg-sky-400" : on ? "bg-emerald-400" : "bg-muted-foreground/40",
                          )}
                        />
                      </span>
                      {!folded && (
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{d.name}</span>
                          {inUse && <span className="block truncate text-[10.5px] text-sky-400">{t("devicesInUse")}</span>}
                        </span>
                      )}
                      {!folded && (starting === d.udid || stopping === d.udid) && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
                    </button>
                    {!folded && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          className="rounded p-0.5 opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100"
                          aria-label={t("devicesMore")}
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => void act({ action: "simulator", device: d.udid })}>
                            <AppWindow className="h-3.5 w-3.5" /> {t("devicesOpenSimulator")}
                          </DropdownMenuItem>
                          {on && (
                            <DropdownMenuItem onClick={() => void shutDown(d.udid)}>
                              <Power className="h-3.5 w-3.5" /> {t("devicesShutDown")}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {data?.needsRuntime && !folded && (
          <div className="shrink-0 border-t border-border p-2 text-[11.5px] text-muted-foreground">
            <p className="mb-1.5">{t("devicesNeedsRuntime")}</p>
            <Button size="sm" variant="outline" className="w-full" onClick={() => void act({ action: "runtime" })}>
              <Download className="h-3.5 w-3.5" /> {t("devicesDownloadRuntime")}
            </Button>
          </div>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {current && (
          <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
            <span className="min-w-0 flex-1 truncate text-[12.5px]">
              {current.name} <span className="text-muted-foreground">· {current.os}</span>
            </span>
            <Button
              size="sm"
              variant="ghost"
              className={cn("h-7 gap-1.5 rounded-md px-2 text-[11.5px]", current.recording && "text-red-400")}
              disabled={current.state !== "booted" || recordBusy}
              onClick={() => void record(current.udid, current.recording ? "stop" : "start")}
              title={current.recording ? t("devicesRecordStop") : t("devicesRecordStart")}
            >
              {current.recording ? <Square className="h-3 w-3 fill-current" /> : <Circle className="h-3 w-3 fill-red-500 text-red-500" />}
              {current.recording ? t("devicesRecording") : t("devicesRecord")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                disabled={current.state !== "booted"}
                title={t("devicesAppearance")}
                aria-label={t("devicesAppearance")}
              >
                <Sun className="h-3.5 w-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => void act({ action: "set", device: current.udid, setting: "appearance", value: "light" })}>
                  <Sun className="h-3.5 w-3.5" /> {t("devicesLight")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void act({ action: "set", device: current.udid, setting: "appearance", value: "dark" })}>
                  <Moon className="h-3.5 w-3.5" /> {t("devicesDark")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              size="icon-sm"
              variant="ghost"
              className="rounded-md"
              disabled={!current.streamUrl}
              onClick={() => setReloads((n) => n + 1)}
              title={t("devicesReload")}
              aria-label={t("devicesReload")}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              className="rounded-md"
              onClick={() => void act({ action: "simulator", device: current.udid })}
              title={t("devicesOpenSimulator")}
              aria-label={t("devicesOpenSimulator")}
            >
              <AppWindow className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
        {failed && (
          <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-2 text-[11.5px] text-destructive">
            <span className="min-w-0 flex-1 truncate" title={failed}>
              {failed}
            </span>
            <Button size="icon-sm" variant="ghost" className="rounded-md" onClick={() => setFailed(null)} aria-label={t("devicesDismiss")}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
        {clip && (
          <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-2 text-[11.5px] text-muted-foreground">
            <span className="min-w-0 flex-1 truncate" title={clip}>
              {t("devicesClipSaved", { file: clip.slice(clip.lastIndexOf("/") + 1) })}
            </span>
            <Button size="sm" variant="ghost" className="h-6 px-2 text-[11.5px]" onClick={() => void act({ action: "reveal", path: clip })}>
              <FolderOpen className="h-3.5 w-3.5" /> {t("devicesShowInFinder")}
            </Button>
            <Button size="icon-sm" variant="ghost" className="rounded-md" onClick={() => setClip(null)} aria-label={t("devicesDismiss")}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
        <div className="relative min-h-0 flex-1">
          {error ? (
            <Centered>
              <p className="max-w-96 text-destructive">{error}</p>
              {current && (
                <Button size="sm" variant="outline" onClick={() => void show(current.udid)}>
                  {t("devicesRetry")}
                </Button>
              )}
            </Centered>
          ) : current && stopping === current.udid ? (
            <Centered>
              <Loader2 className="h-4 w-4 animate-spin" />
              <p>{t("devicesStopping", { name: current.name })}</p>
            </Centered>
          ) : current?.streamUrl && data?.canStream ? (
            native ? (
              <NativePage
                url={current.streamUrl}
                instance={instance}
                profile=""
                reloads={reloads}
                onNavigated={ignoreNavigation}
                onUnavailable={() => setNative(false)}
              />
            ) : (
              <iframe key={`${current.streamUrl}#${reloads}`} src={current.streamUrl} title={current.name} className="h-full w-full" />
            )
          ) : data && !data.supported ? (
            <Centered>
              <Smartphone className="h-6 w-6" />
              {data.missing === "xcode" ? (
                <>
                  <p className="max-w-80 font-medium text-foreground">{t("devicesNoXcode")}</p>
                  <p className="max-w-80">{t("devicesNoXcodeHow")}</p>
                  <code className="rounded bg-muted px-2 py-1 text-[11px]">sudo xcode-select -s /Applications/Xcode.app</code>
                  <a
                    href="https://apps.apple.com/app/xcode/id497799835"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[12px] text-primary underline-offset-2 hover:underline"
                  >
                    {t("devicesGetXcode")}
                  </a>
                </>
              ) : (
                <p className="max-w-80">{t("devicesNoPlatform")}</p>
              )}
            </Centered>
          ) : current && data && !data.canStream ? (
            <Centered>
              <p className="max-w-80">{t("devicesIntel")}</p>
            </Centered>
          ) : current && current.state === "shutdown" && starting !== current.udid ? (
            <Centered>
              <Power className="h-6 w-6" />
              <p>{t("devicesOff", { name: current.name })}</p>
              <Button size="sm" variant="outline" onClick={() => void show(current.udid)}>
                {t("devicesTurnOn")}
              </Button>
            </Centered>
          ) : current ? (
            <Centered>
              <Loader2 className="h-4 w-4 animate-spin" />
              <p>{t("devicesStarting", { name: current.name })}</p>
            </Centered>
          ) : (
            <Centered>
              <Smartphone className="h-6 w-6" />
              <p className="max-w-72">{t("devicesEmpty")}</p>
            </Centered>
          )}
        </div>
      </div>
    </div>
  );
}

/** serve-sim's page does not navigate; nothing to follow. */
const ignoreNavigation = () => undefined;

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-[12.5px] text-muted-foreground">{children}</div>;
}
