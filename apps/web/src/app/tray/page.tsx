"use client";

// The popover under the menu bar icon (desktop app). The shell opens this page
// in a small borderless window on a left click; clicking away closes it.

import { useEffect, useState } from "react";

import type { TraySession } from "@/app/api/tray/route";
import { useT } from "@/i18n/provider";
import { formatBytes } from "@/lib/status-summary";
import { cn } from "@/lib/utils";

type Shell = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
type Data = {
  sessions: TraySession[];
  working: number;
  sandboxes: { id: string; name: string; provider: string }[];
  cpu: number | null;
  rssBytes: number;
};

const shell = () => (window as unknown as { __TAURI_INTERNALS__?: Shell }).__TAURI_INTERNALS__;

function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "<1 min";
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h` : `${Math.round(h / 24)} d`;
}

const DOT: Record<TraySession["state"], string> = {
  working: "bg-emerald-400",
  unread: "bg-sky-400",
  error: "bg-red-400",
  idle: "bg-zinc-500",
};

function Bar({ pct, className }: { pct: number; className: string }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
      <div className={cn("h-full rounded-full", className)} style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
    </div>
  );
}

export default function TrayPage() {
  const t = useT("layout");
  const [data, setData] = useState<Data | null>(null);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch("/api/tray", { cache: "no-store" });
        if (res.ok && !stopped) setData((await res.json()) as Data);
      } catch {
        /* the server restarting: the next tick */
      }
    };
    void load();
    const id = window.setInterval(load, 3000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, []);

  const open = (path?: string) => void shell()?.invoke("tray_open", { path });
  const label = (s: string) => <p className="px-1 pt-3 pb-1.5 text-[10.5px] font-medium tracking-[0.08em] text-muted-foreground">{s}</p>;

  return (
    <main className="flex h-screen flex-col overflow-hidden rounded-[14px] border border-white/10 bg-card p-3 text-foreground select-none">
      <div className="flex items-center gap-2 px-1">
        <span className="text-[15px] font-semibold">Nexus</span>
        <span className={cn("h-2 w-2 rounded-full", data && data.working > 0 ? "bg-emerald-400" : "bg-zinc-500")} />
        <span className="text-[12px] text-muted-foreground">
          {data && data.working > 0 ? t("trayWorking", { count: data.working }) : t("trayIdle")}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {label(t("trayConversations"))}
        <div className="space-y-1.5">
          {data?.sessions.length === 0 && <p className="px-1 text-[12.5px] text-muted-foreground">{t("trayNoConversations")}</p>}
          {data?.sessions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => open(`/bots?bot=${encodeURIComponent(s.botId)}&conversation=${encodeURIComponent(s.id)}`)}
              className="block w-full rounded-[10px] bg-white/[0.06] px-3 py-2 text-left hover:bg-white/10"
            >
              <span className="flex items-center gap-2">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", DOT[s.state], s.state === "working" && "animate-pulse")} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{s.project || s.title}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {s.state === "unread" ? t("trayUnread") : `${s.place} · ${ago(s.at)}`}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">{s.snippet || s.title}</span>
            </button>
          ))}
        </div>

        {label(t("traySandboxes"))}
        <div className="rounded-[10px] bg-white/[0.06] px-3 py-2 text-[12.5px]">
          {data && data.sandboxes.length === 0 ? (
            <span className="text-muted-foreground">{t("trayNoSandboxes")}</span>
          ) : (
            data?.sandboxes.map((sb) => (
              <div key={sb.id} className="flex justify-between py-0.5">
                <span className="truncate">{sb.name}</span>
                <span className="text-muted-foreground">{sb.provider}</span>
              </div>
            ))
          )}
        </div>

        {label(t("trayApp"))}
        <div className="space-y-2.5 rounded-[10px] bg-white/[0.06] px-3 py-2.5 text-[11.5px]">
          <div>
            <div className="mb-1 flex justify-between text-muted-foreground">
              <span>CPU</span>
              <span className="text-foreground">{data?.cpu == null ? "—" : `${Math.round(data.cpu)}%`}</span>
            </div>
            <Bar pct={data?.cpu ?? 0} className="bg-emerald-400" />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-muted-foreground">
              <span>{t("trayMemory")}</span>
              <span className="text-foreground">{data ? formatBytes(data.rssBytes) : "—"}</span>
            </div>
            <Bar pct={data ? (data.rssBytes / (1024 ** 3)) * 100 : 0} className="bg-sky-400" />
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={() => open()}
        className="mt-3 h-9 w-full rounded-[10px] bg-blue-500 text-[13px] font-semibold text-white hover:bg-blue-400"
      >
        {t("trayOpen")}
      </button>
      <div className="flex justify-end px-1 pt-2">
        <button type="button" onClick={() => void shell()?.invoke("tray_quit")} className="text-[12px] text-muted-foreground hover:text-foreground">
          {t("trayQuit")}
        </button>
      </div>
    </main>
  );
}
