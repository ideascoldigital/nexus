"use client";

// The popover under the menu bar icon (desktop app). The shell opens this page
// in a small borderless window on a left click; clicking away closes it.

import { useEffect, useState } from "react";

import type { TrayUsage } from "@/lib/tray-usage";
import type { TrayData, TraySession, TraySandbox } from "@/app/api/tray/route";
import { useT } from "@/i18n/provider";
import { formatBytes } from "@/lib/status-summary";
import type { TraySample } from "@/lib/tray-history";
import type { TrayPrefs } from "@/lib/tray-prefs";

type Shell = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
const shell = () => (window as unknown as { __TAURI_INTERNALS__?: Shell }).__TAURI_INTERNALS__;

// The design's palette: it reads the same in light and dark, so it is not themed.
const C = {
  bg: "#1c212b",
  card: "#232a36",
  line: "#2f3846",
  text: "#e8eaed",
  dim: "#9aa3b2",
  ok: "#5eead4",
  warn: "#fbbf24",
  bad: "#f87171",
  mem: "#a78bfa",
};

const STATE_COLOR: Record<TraySession["state"], string> = {
  working: C.ok,
  needs: C.warn,
  unread: "#7dd3fc",
  error: C.bad,
  idle: "#6b7280",
};

function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "<1 min";
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h` : `${Math.round(h / 24)} d`;
}

/** 12400 → "12.4k", 3_200_000 → "3.2M". */
function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(n));
}

const usd = (n: number) => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);

function Spark({ values, color, label }: { values: number[]; color: string; label: string }) {
  const w = 150;
  const h = 28;
  if (values.length < 2) return <svg width={w} height={h} role="img" aria-label={label} />;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 3 - (v / max) * (h - 6)).toFixed(1)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" />
    </svg>
  );
}

const sectionLabel = { fontSize: 11, letterSpacing: ".06em", color: C.dim } as const;

function UsageSection({ usage }: { usage: TrayUsage }) {
  const t = useT("layout");
  const { today, week, days } = usage;
  const fresh = today.input + today.output;
  const maxDay = Math.max(...days.map((d) => d.costUsd), 0.0001);
  const weekDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: "narrow" });
  return (
    <section className="flex flex-col gap-1.5">
      <div style={sectionLabel}>{t("trayUsage")}</div>
      <div style={{ background: C.card, borderRadius: 8, padding: "8px 10px" }} className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <span>
            <span style={{ fontSize: 18, fontWeight: 700 }}>{usd(today.costUsd)}</span>
            <span style={{ fontSize: 11, color: C.dim }}> {t("trayToday")} · {t("trayRuns", { n: today.runs })}</span>
          </span>
          <span style={{ fontSize: 11, color: C.dim }}>
            {t("trayWeek")} {usd(week.costUsd)} · {t("trayRuns", { n: week.runs })}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-1.5 text-center">
          {[
            [t("trayTokIn"), today.input, C.ok],
            [t("trayTokOut"), today.output, C.mem],
            [t("trayTokCacheRead"), today.cacheRead, C.dim],
            [t("trayTokCacheWrite"), today.cacheWrite, C.dim],
          ].map(([label, n, color]) => (
            <div key={label as string}>
              <div style={{ fontSize: 13, fontWeight: 600, color: color as string }}>{compact(n as number)}</div>
              <div style={{ fontSize: 10, color: C.dim }}>{label as string}</div>
            </div>
          ))}
        </div>
        {fresh === 0 && today.runs > 0 && <div style={{ fontSize: 11, color: C.dim }}>{t("trayNoTokens")}</div>}
        <div className="flex items-end gap-1" style={{ height: 44 }} role="img" aria-label={t("trayWeek")}>
          {days.map((d, i) => (
            <div key={d.day} className="flex flex-1 flex-col items-center gap-0.5" title={`${d.day} · ${usd(d.costUsd)} · ${compact(d.tokens)}`}>
              <div
                style={{
                  width: "100%",
                  height: Math.max(2, (d.costUsd / maxDay) * 30),
                  borderRadius: 2,
                  background: i === days.length - 1 ? C.ok : "#3b4658",
                }}
              />
              <span style={{ fontSize: 9, color: C.dim }}>{weekDay(d.day)}</span>
            </div>
          ))}
        </div>
        {usage.bySource.length > 0 && (
          <div className="flex flex-col gap-1" style={{ borderTop: `1px solid ${C.line}`, paddingTop: 6 }}>
            {usage.bySource.map((r) => (
              <div key={r.name} style={{ fontSize: 12 }} className="flex items-center justify-between gap-2">
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <span style={{ color: C.dim }} className="shrink-0">
                  {compact(r.tokens)} · {usd(r.costUsd)}
                </span>
              </div>
            ))}
          </div>
        )}
        {usage.byModel.some((m) => m.name !== "—") && (
          <div style={{ fontSize: 11, color: C.dim }} className="truncate">
            {usage.byModel.map((m) => `${m.name.replace(/^claude-/, "")} ${usd(m.costUsd)}`).join(" · ")}
          </div>
        )}
      </div>
    </section>
  );
}

export default function TrayPage() {
  const t = useT("layout");
  const [data, setData] = useState<TrayData | null>(null);
  const [configuring, setConfiguring] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await fetch("/api/tray", { cache: "no-store" });
      if (res.ok) setData((await res.json()) as TrayData);
    } catch {
      /* the server restarting: the next tick */
    }
  };
  useEffect(() => {
    void load();
    const id = window.setInterval(load, 3000);
    return () => window.clearInterval(id);
  }, []);

  const open = (path?: string) => void shell()?.invoke("tray_open", { path });
  const openSession = (s: TraySession) =>
    open(`/bots?bot=${encodeURIComponent(s.botId)}${s.conversationId ? `&conversation=${encodeURIComponent(s.conversationId)}` : ""}`);

  const stop = async (sb: TraySandbox) => {
    // A cloud sandbox bills until it is gone: destroying asks twice. A local
    // one is only paused, which is undone from its own page.
    if (sb.cloud && confirming !== sb.id) {
      setConfirming(sb.id);
      return;
    }
    setConfirming(null);
    setBusy(sb.id);
    try {
      const base = `/api/projects/${sb.projectId}/sandboxes/${sb.id}`;
      await (sb.cloud
        ? fetch(base, { method: "DELETE" })
        : fetch(`${base}/power`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "pause" }) }));
    } finally {
      setBusy(null);
      void load();
    }
  };

  const setPrefs = async (patch: Partial<TrayPrefs>) => {
    if (data) setData({ ...data, prefs: { ...data.prefs, ...patch } });
    await fetch("/api/tray/prefs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
    void load();
  };

  const stateText: Record<TraySession["state"], string> = {
    working: t("trayStateWorking"),
    needs: t("trayStateNeeds"),
    unread: t("trayStateUnread"),
    error: t("trayStateError"),
    idle: t("trayStateIdle"),
  };
  const cpuSeries = (data?.history ?? []).map((s: TraySample) => s.cpu ?? 0);
  const memSeries = (data?.history ?? []).map((s: TraySample) => s.rss);
  const btn = { border: `1px solid #3b4658`, background: "transparent", color: C.text, borderRadius: 6, fontSize: 11, padding: "3px 8px", cursor: "pointer" } as const;

  return (
    <main
      style={{ background: C.bg, color: C.text, border: `1px solid ${C.line}` }}
      className="flex h-screen flex-col gap-3.5 overflow-y-auto rounded-[14px] p-3.5 select-none"
    >
      <div className="flex items-center justify-between">
        <b className="text-[14px]">{t("trayTitle")}</b>
        <span style={{ fontSize: 11, color: C.dim }}>{t("trayRefresh")}</span>
      </div>

      {configuring ? (
        <div className="flex flex-col gap-3">
          <div style={sectionLabel}>{t("trayBarLabel")}</div>
          {(["minimal", "normal"] as const).map((d) => (
            <label key={d} className="flex cursor-pointer items-center gap-2 text-[12.5px]">
              <input type="radio" name="density" checked={data?.prefs.density === d} onChange={() => void setPrefs({ density: d })} />
              {d === "minimal" ? t("trayDensityMinimal") : t("trayDensityNormal")}
            </label>
          ))}
          <div style={{ ...sectionLabel, marginTop: 6 }}>{t("trayWarnLabel")}</div>
          <label className="flex cursor-pointer items-center gap-2 text-[12.5px]">
            <input type="checkbox" checked={data?.prefs.notifySandbox ?? true} onChange={(e) => void setPrefs({ notifySandbox: e.target.checked })} />
            {t("trayWarnSandbox")}
          </label>
        </div>
      ) : (
        <>
          <section className="flex flex-col gap-1.5">
            <div style={sectionLabel}>{t("trayActive", { n: data ? data.working + data.needs : 0 })}</div>
            {data?.sessions.length === 0 && <p style={{ fontSize: 12.5, color: C.dim }}>{t("trayNothing")}</p>}
            {data?.sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => openSession(s)}
                style={{ background: C.card, borderRadius: 8, border: 0, color: "inherit", textAlign: "left", cursor: "pointer" }}
                className="flex items-center gap-2.5 px-2.5 py-2"
              >
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: STATE_COLOR[s.state], flexShrink: 0 }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold">{s.project || s.title}</span>
                  <span style={{ fontSize: 11, color: C.dim }} className="block truncate">
                    {s.snippet || `${s.title} · ${s.place} · ${ago(s.at)}`}
                  </span>
                </span>
                <span style={{ fontSize: 11, color: s.state === "idle" ? C.dim : STATE_COLOR[s.state] }} className="shrink-0">
                  {stateText[s.state]}
                </span>
              </button>
            ))}
          </section>

          {data && <UsageSection usage={data.usage} />}

          <section className="flex flex-col gap-1.5">
            <div style={sectionLabel}>{t("traySandboxes", { n: data?.sandboxes.length ?? 0 })}</div>
            {data?.sandboxes.length === 0 && <p style={{ fontSize: 12.5, color: C.dim }}>{t("trayNoSandboxes")}</p>}
            {data?.sandboxes.map((sb) => (
              <div key={sb.id} style={{ background: C.card, borderRadius: 8, fontSize: 12 }} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                <span className="min-w-0 flex-1 truncate">
                  {sb.provider} · {sb.name}
                </span>
                <span style={{ color: sb.cloud && sb.hours >= 4 ? C.warn : C.dim }} className="shrink-0">
                  {sb.hours < 1 ? "<1 h" : `${Math.round(sb.hours)} h`}
                </span>
                <button type="button" disabled={busy === sb.id} onClick={() => void stop(sb)} style={btn}>
                  {confirming === sb.id ? t("trayDestroyConfirm") : sb.cloud ? t("trayDestroy") : t("trayPause")}
                </button>
              </div>
            ))}
          </section>

          <section className="flex flex-col gap-1.5">
            <div style={sectionLabel}>{t("trayApp")}</div>
            <div className="flex gap-2.5">
              <div style={{ flex: 1, background: C.card, borderRadius: 8, padding: "8px 10px" }}>
                <div style={{ fontSize: 11, color: C.dim }}>{t("trayCpu")}</div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{data?.cpu == null ? "—" : `${Math.round(data.cpu)}%`}</div>
                <Spark values={cpuSeries} color={C.ok} label={t("trayCpu")} />
              </div>
              <div style={{ flex: 1, background: C.card, borderRadius: 8, padding: "8px 10px" }}>
                <div style={{ fontSize: 11, color: C.dim }}>{t("trayMemory")}</div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{data ? formatBytes(data.rssBytes) : "—"}</div>
                <Spark values={memSeries} color={C.mem} label={t("trayMemory")} />
              </div>
            </div>
          </section>
        </>
      )}

      <div style={{ borderTop: `1px solid ${C.line}`, paddingTop: 10 }} className="mt-auto flex items-center justify-between">
        <button type="button" onClick={() => open()} style={{ border: 0, background: "transparent", color: C.ok, fontSize: 12, cursor: "pointer" }}>
          {t("trayOpen")}
        </button>
        <span className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setConfiguring((v) => !v)}
            style={{ border: 0, background: "transparent", color: C.dim, fontSize: 12, cursor: "pointer" }}
          >
            {configuring ? t("trayDone") : t("trayConfigure")}
          </button>
          <button type="button" onClick={() => void shell()?.invoke("tray_quit")} style={{ border: 0, background: "transparent", color: C.dim, fontSize: 12, cursor: "pointer" }}>
            {t("trayQuit")}
          </button>
        </span>
      </div>
    </main>
  );
}
