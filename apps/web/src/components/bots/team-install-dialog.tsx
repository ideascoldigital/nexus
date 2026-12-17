"use client";

// Importing somebody else's team folder (spec 43). Teams of your own are built
// by talking (D-127); this is the other half: a folder a person handed you.
//
// What this dialog does, and it is nearly all it does, is show what the folder
// would bring BEFORE anything is written — how many bots, whose judgement travels
// with them, where the data lands, what will run unattended and how much it may
// spend. Installing someone else's team is adopting how they work, and reading
// their YAML is no way to find that out.

import { useMutation } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bot, CalendarClock, FileSpreadsheet, Gauge, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { channelsFor } from "@/lib/bot-channels";
import { cn } from "@/lib/utils";
import { installTeamFolder, previewTeamFolder, type TeamInstalled, type TeamPreview } from "@/services/teams-api";

type Props = { open: boolean; onClose: () => void; onInstalled?: (botId: string) => void };

export function TeamInstallDialog({ open, onClose, onInstalled }: Props) {
  const { toast } = useToast();
  const t = useT("teams");
  const tc = useT("common");
  const qc = useQueryClient();
  const [dir, setDir] = useState("");
  const [preview, setPreview] = useState<TeamPreview | null>(null);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [sheetId, setSheetId] = useState("");
  const [done, setDone] = useState<TeamInstalled | null>(null);

  const read = useMutation({
    mutationFn: () => previewTeamFolder(dir.trim()),
    onSuccess: (p) => {
      setPreview(p);
      const need = p.needs.channels[0];
      setChannelId(need ? (channelsFor(need)[0]?.id ?? null) : null);
    },
    onError: (err) => {
      setPreview(null);
      toast({ title: t("installReadFailed"), description: msg(err), variant: "destructive" });
    },
  });

  const install = useMutation({
    mutationFn: () =>
      installTeamFolder({ dir: dir.trim(), channelId, ...(sheetId.trim() ? { sheetId: sheetId.trim() } : {}) }),
    onSuccess: (res) => {
      setDone(res);
      qc.invalidateQueries({ queryKey: ["teams"] });
      qc.invalidateQueries({ queryKey: ["bots"] });
    },
    onError: (err) => toast({ title: t("installFailed"), description: msg(err), variant: "destructive" }),
  });

  const close = () => {
    setDir("");
    setPreview(null);
    setChannelId(null);
    setSheetId("");
    setDone(null);
    onClose();
  };

  const need = preview?.needs.channels[0];
  const options = need ? channelsFor(need) : [];

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{done ? t("installDoneTitle", { team: preview?.team ?? "" }) : t("installTitle")}</DialogTitle>
        </DialogHeader>

        {done ? (
          <Installed done={done} onOpenBot={onInstalled} onClose={close} />
        ) : (
          <div className="min-w-0 space-y-4">
            <div>
              <label htmlFor="team-dir" className="mb-1.5 block text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                {t("installFolder")}
              </label>
              <div className="flex gap-2">
                <input
                  id="team-dir"
                  value={dir}
                  onChange={(e) => {
                    setDir(e.target.value);
                    setPreview(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && dir.trim() && read.mutate()}
                  placeholder="/Users/you/teams/school-sales"
                  className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-[12.5px] outline-none focus:border-foreground/30"
                />
                <button
                  type="button"
                  disabled={!dir.trim() || read.isPending}
                  onClick={() => read.mutate()}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg bg-secondary px-3.5 text-[13px] font-medium transition-opacity hover:opacity-85 disabled:opacity-50"
                >
                  {read.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {t("installSeeWhatItBrings")}
                </button>
              </div>
              <p className="mt-1.5 text-[11.5px] text-muted-foreground">
                {t.rich("installFolderHint", undefined, { code: (c) => <span className="font-mono">{c}</span> })}
              </p>
            </div>

            {preview && (
              <>
                <div className="min-w-0 space-y-3 rounded-xl border border-border bg-muted/30 p-3.5">
                  <div>
                    <p className="text-[14px] font-semibold">{preview.team}</p>
                    {preview.tagline && <p className="text-[12.5px] text-muted-foreground">{preview.tagline}</p>}
                  </div>

                  <Brings icon={<Bot className="h-3.5 w-3.5" />} label={t("installBots", { count: preview.bots.length })}>
                    {preview.bots.map((b) => (
                      <li key={b.name}>
                        <span className="text-foreground">{b.name}</span>
                        {b.role ? ` — ${b.role}` : ""}
                        {!b.needsComputer && <span className="text-muted-foreground"> · {t("installNoComputer")}</span>}
                      </li>
                    ))}
                  </Brings>

                  {preview.skills.length > 0 && (
                    <Brings
                      icon={<Sparkles className="h-3.5 w-3.5" />}
                      label={t("installSkills", { count: preview.skills.length })}
                      note={t("installSkillsNote")}
                    >
                      <li className="font-mono text-[11.5px]">{preview.skills.join(" · ")}</li>
                    </Brings>
                  )}

                  {preview.store && (
                    <Brings icon={<FileSpreadsheet className="h-3.5 w-3.5" />} label={t("installOneSheet")}>
                      <li>
                        «{preview.store.name}» — {preview.store.tabs.join(", ")}
                      </li>
                    </Brings>
                  )}

                  {preview.routines.length > 0 && (
                    <Brings icon={<CalendarClock className="h-3.5 w-3.5" />} label={t("installRoutines", { count: preview.routines.length })}>
                      {preview.routines.map((r, i) => (
                        <li key={i}>
                          <span className="text-foreground">{r.bot}</span> · {r.name || t("installUnnamed")} — {r.when}
                        </li>
                      ))}
                    </Brings>
                  )}

                  {Object.keys(preview.limits).length > 0 && (
                    <Brings icon={<Gauge className="h-3.5 w-3.5" />} label={t("installLimits")}>
                      <li>{limitsLine(t, preview.limits)}</li>
                    </Brings>
                  )}
                </div>

                {options.length > 0 && (
                  <div>
                    <p className="mb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                      {t("installWhereTheyWrite")}
                    </p>
                    <p className="mb-2 text-[11.5px] text-muted-foreground">
                      {t("installChannelAsk", { need: need ?? "" })}
                    </p>
                    <div className="space-y-1.5">
                      {options.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setChannelId(c.id)}
                          className={cn(
                            "flex w-full min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                            channelId === c.id ? "border-foreground/40 bg-muted/60" : "border-border hover:bg-muted/30",
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border",
                              channelId === c.id ? "border-foreground bg-foreground" : "border-muted-foreground/50",
                            )}
                          />
                          <span className="min-w-0">
                            <span className="block text-[13px] font-medium">{c.label}</span>
                            <span className="block text-[11px] leading-snug text-muted-foreground">{c.note}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                    {channelId && <ChannelWarning id={channelId} />}
                  </div>
                )}

                {preview.store && (
                  <div>
                    <label htmlFor="team-sheet" className="mb-1.5 block text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                      {t("installSheetLabel")}
                    </label>
                    <input
                      id="team-sheet"
                      value={sheetId}
                      onChange={(e) => setSheetId(e.target.value)}
                      placeholder={t("installSheetPlaceholder")}
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-[12.5px] outline-none focus:border-foreground/30"
                    />
                    <p className="mt-1.5 text-[11.5px] text-muted-foreground">
                      {t("installSheetHint")}
                    </p>
                  </div>
                )}

                {preview.warnings.length > 0 && (
                  <div className="flex gap-2.5 rounded-xl bg-muted/50 p-3 text-[12px] leading-relaxed text-muted-foreground">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="min-w-0 space-y-1">
                      {preview.warnings.map((w, i) => (
                        <p key={i}>{w}</p>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="flex items-center gap-3 border-t border-border pt-3">
              <p className="mr-auto text-[11.5px] text-muted-foreground">
                {preview ? t("installNothingWritten") : ""}
              </p>
              <button type="button" onClick={close} className="text-[13px] text-muted-foreground transition-colors hover:text-foreground">
                {tc("cancel")}
              </button>
              <button
                type="button"
                disabled={!preview || install.isPending}
                onClick={() => install.mutate()}
                className="flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50"
              >
                {install.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t("installButton")}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Brings({
  icon,
  label,
  note,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[12px] font-medium">
        <span className="text-muted-foreground">{icon}</span>
        {label}
        {note && <span className="font-normal text-muted-foreground">· {note}</span>}
      </div>
      <ul className="mt-1 ml-5 space-y-0.5 text-[12.5px] leading-relaxed text-muted-foreground">{children}</ul>
    </div>
  );
}

/** What picking a browser channel actually commits the person to: a phone, scanned on a bot's screen. */
function ChannelWarning({ id }: { id: string }) {
  const t = useT("teams");
  const c = channelsFor("messaging").find((x) => x.id === id);
  if (!c?.caps.browser) return null;
  return (
    <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">
      {t.rich(
        "installChannelWarning",
        { url: c.url?.replace("https://", "") ?? "" },
        { code: (chunks) => <span className="font-mono">{chunks}</span> },
      )}
    </p>
  );
}

function Installed({
  done,
  onOpenBot,
  onClose,
}: {
  done: TeamInstalled;
  onOpenBot?: (botId: string) => void;
  onClose: () => void;
}) {
  const t = useT("teams");
  const tc = useT("common");
  return (
    <div className="min-w-0 space-y-3">
      <p className="text-[13px] text-muted-foreground">
        {t("installedSummary", {
          bots: done.bots.length,
          skills: done.skillsAdded.length,
          routines: done.routines,
        })}
      </p>
      {done.skillsKept.length > 0 && (
        <p className="text-[12.5px] text-muted-foreground">
          {t("installedSkillsKept", { names: done.skillsKept.join(", ") })}
        </p>
      )}
      {done.notes.length > 0 && (
        <div className="space-y-1 rounded-xl bg-muted/50 p-3 text-[12px] leading-relaxed text-muted-foreground">
          {done.notes.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </div>
      )}
      <div className="flex items-center justify-end gap-3 border-t border-border pt-3">
        <button type="button" onClick={onClose} className="text-[13px] text-muted-foreground transition-colors hover:text-foreground">
          {tc("close")}
        </button>
        {done.bots[0] && onOpenBot && (
          <button
            type="button"
            onClick={() => {
              onOpenBot(done.bots[0]!.id);
              onClose();
            }}
            className="h-9 rounded-full bg-foreground px-4 text-[13px] font-medium text-background transition-opacity hover:opacity-85"
          >
            {t("installedOpenBot", { name: done.bots[0].name })}
          </button>
        )}
      </div>
    </div>
  );
}

function limitsLine(t: Translator<"teams">, l: TeamPreview["limits"]): string {
  return [
    l.newRowsPerDay ? t("limitNewPerDay", { n: l.newRowsPerDay }) : "",
    l.maxTouches ? t("limitMaxTouches", { n: l.maxTouches }) : "",
    l.perProspectPerDay ? t("limitPerProspectPerDay", { n: l.perProspectPerDay }) : "",
    l.hours ? t("limitHours", { hours: l.hours }) : "",
    l.stopAfter ? t("limitStopAfter", { n: l.stopAfter }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

const msg = (err: unknown) => (err instanceof Error ? err.message : undefined);
