"use client";

// About — what this install actually is: which build is serving the page, the
// commit it came from, where it runs, and whether anything newer is published.
//
// The statusbar already carries the version in two glyphs. This exists for the
// moment that is not enough: two installs disagreeing, a bug report that needs
// a commit, or an update that claims to have happened. Everything here is read
// from /api/version — the server's answer, so a browser pointed at a Nexus host
// describes that host and not the laptop looking at it.

import { useQuery } from "@tanstack/react-query";
import { AppWindow, Check, Download, ExternalLink, FlaskConical, GitBranch, Loader2, RefreshCw, Scale, ShieldAlert } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import type { AppVersion } from "@/app/api/version/route";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { REPO, REPO_URL } from "@/lib/repo";
import { SelfUpdateCard } from "@/components/settings/nexus-hosts";
import { getHostReadiness } from "@/services/hosts";
import { checkPrerelease, checkUpdates, installUpdate, openExternal, restartApp, type PrereleaseStatus, type UpdateStatus } from "@/services/updates";

/** A dev checkout has no build date; a release image does. */
function builtWhen(t: Translator<"settings">, builtAt: string | null): string {
  if (!builtAt) return t("aboutNotPackaged");
  const d = new Date(builtAt);
  return Number.isNaN(d.getTime()) ? builtAt : t("aboutBuiltAt", { date: d.toLocaleString(t.locale) });
}

export function AboutSection() {
  const t = useT("settings");
  const tc = useT("common");
  const { data, isLoading } = useQuery({
    queryKey: ["app-version"],
    queryFn: async (): Promise<AppVersion> => {
      const res = await fetch("/api/version", { cache: "no-store" });
      if (!res.ok) throw new Error("Could not read this build's version");
      return res.json();
    },
  });

  // On a host the update is a button here, not a sentence: it is where people
  // look for it (the same card lives under Backup & migration).
  const { data: readiness } = useQuery({ queryKey: ["host-readiness"], queryFn: getHostReadiness });
  const isHost = Boolean(readiness?.isHost);

  // Not on load: an update check reaches GitHub, and opening About should not.
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<UpdateStatus | null | undefined>(undefined);
  const check = async () => {
    setChecking(true);
    setChecked(await checkUpdates(true));
    setChecking(false);
  };

  // Pre-releases are a separate, deliberate ask: they are never offered by the
  // badge or the auto-updater, so the only way to one is this button.
  const [lookingPre, setLookingPre] = useState(false);
  const [pre, setPre] = useState<PrereleaseStatus | null | undefined>(undefined);
  const lookForPre = async () => {
    setLookingPre(true);
    setPre(await checkPrerelease());
    setLookingPre(false);
  };

  // The native app installs a pre-release itself (download, replace, then a
  // restart the user chooses); elsewhere it stays a download link.
  const [installing, setInstalling] = useState<"idle" | "installing" | "installed" | "restarting">("idle");
  const [installError, setInstallError] = useState<string | null>(null);
  const installPre = async (tag: string) => {
    setInstallError(null);
    setInstalling("installing");
    try {
      await installUpdate(tag);
      setInstalling("installed");
    } catch (e) {
      setInstallError(e instanceof Error ? e.message : String(e));
      setInstalling("idle");
    }
  };
  const restartNow = async () => {
    setInstalling("restarting");
    try {
      await restartApp();
    } catch (e) {
      setInstallError(e instanceof Error ? e.message : String(e));
      setInstalling("installed");
    }
  };

  if (isLoading || !data) {
    return <Loader2 className="mx-auto my-8 h-4 w-4 animate-spin text-muted-foreground" />;
  }

  // `sameCommit` is why this is not just `newer`: an edge build made minutes
  // before the tag landed carries a describe of the *older* release, so version
  // numbers alone offer an update to the code already running.
  const behind = checked && checked.newer && !checked.sameCommit;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3.5">
        <Image src="/nexus-logo.svg" alt="" width={48} height={48} className="rounded-xl" priority />
        <div className="min-w-0">
          <p className="text-[15px] font-semibold leading-tight">Nexus</p>
          <p className="text-[12.5px] text-muted-foreground">{t("aboutTagline")}</p>
        </div>
      </div>

      <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border text-[13px]">
        <Line label={t("aboutVersion")} value={`v${data.version}`} href={data.releaseUrl} hrefLabel={t("aboutReleaseNotes")}>
          {builtWhen(t, data.builtAt)}
        </Line>
        <Line
          label={t("aboutCommit")}
          value={data.gitSha ? data.gitSha.slice(0, 10) : t("aboutCommitUnknown")}
          href={data.commitUrl ?? undefined}
          hrefLabel={t("aboutViewOnGithub")}
        >
          {data.gitSha ? t("aboutCommitExact") : t("aboutCommitNone")}
        </Line>
        <Line
          label={t("aboutRunningAs")}
          icon={<AppWindow className="h-3.5 w-3.5" />}
          value={data.native ? t("aboutDesktopApp") : t("aboutBrowser")}
        >
          {data.image ? t("aboutServingFrom", { image: data.image }) : t("aboutServingThisMachine")}
        </Line>
        <Line
          label={t("aboutLicense")}
          icon={<Scale className="h-3.5 w-3.5" />}
          value={data.license}
          href={`${REPO_URL}/blob/main/LICENSE`}
          hrefLabel={t("aboutReadIt")}
        >
          {t("aboutLicenseNote")}
        </Line>
        {/* The AGPL asks a network operator to put the source within reach of
            the people using it. The repository line above is that link, and
            this is the sentence that goes with it. */}
        <Line
          label={t("aboutWarranty")}
          icon={<ShieldAlert className="h-3.5 w-3.5" />}
          value={tc("none")}
          href={`${REPO_URL}#no-warranty--you-are-the-operator`}
          hrefLabel={t("aboutWhatThatMeans")}
        >
          {t("aboutWarrantyNote")}
        </Line>
        <Line
          label={t("aboutRepository")}
          icon={<GitBranch className="h-3.5 w-3.5" />}
          value={REPO}
          href={REPO_URL}
          hrefLabel={tc("open")}
        >
          {t("aboutRepositoryNote")}
        </Line>
      </dl>

      {/* An update check is a round trip to GitHub, so it is a button, not a
          side effect of opening the page. The statusbar is the one that nags. */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={check}
          disabled={checking}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 text-[12.5px] font-medium disabled:opacity-60"
        >
          {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {t("aboutCheckUpdates")}
        </button>
        {checked === undefined ? null : behind ? (
          <p className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
            <span className="font-medium">{t("aboutVersionOut", { version: checked.latest })}</span>
            <button
              type="button"
              onClick={() => void openExternal(checked.url)}
              className="inline-flex items-center gap-1 underline underline-offset-2"
            >
              {t("aboutWhatChanged")}
              <ExternalLink className="h-3 w-3" />
            </button>
            {data.native ? (
              <span className="text-muted-foreground">· {t("aboutBadgeInstalls")}</span>
            ) : (
              <span className="text-muted-foreground">· {t(isHost ? "aboutUpdateHostBelow" : "aboutUpdateImage")}</span>
            )}
          </p>
        ) : checked === null ? (
          <p className="text-[12.5px] text-muted-foreground">{t("aboutCheckFailed")}</p>
        ) : (
          <p className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
            <Check className="h-3.5 w-3.5" />
            {t("aboutUpToDate", { version: data.version })}
          </p>
        )}
      </div>

      <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
        <p className="flex items-center gap-1.5 text-[12.5px] font-medium">
          <FlaskConical className="h-3.5 w-3.5" />
          {t("aboutPre")}
        </p>
        <p className="text-[11.5px] text-muted-foreground">{t("aboutPreNote")}</p>
        <button
          type="button"
          onClick={lookForPre}
          disabled={lookingPre}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 text-[12.5px] font-medium disabled:opacity-60"
        >
          {lookingPre ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FlaskConical className="h-3.5 w-3.5" />}
          {t("aboutPreCheck")}
        </button>
        {pre === undefined ? null : pre === null ? (
          <p className="text-[12.5px] text-muted-foreground">{t("aboutCheckFailed")}</p>
        ) : pre.prerelease === null ? (
          <p className="text-[12.5px] text-muted-foreground">{t("aboutPreNone", { version: data.version })}</p>
        ) : (
          <div className="space-y-2 text-[12.5px]">
            <p className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium">{t("aboutPreFound", { version: pre.prerelease.version })}</span>
              <button
                type="button"
                onClick={() => void openExternal(pre.prerelease!.url)}
                className="inline-flex items-center gap-1 underline underline-offset-2"
              >
                {t("aboutWhatChanged")}
                <ExternalLink className="h-3 w-3" />
              </button>
            </p>
            {data.native && (
              <div className="space-y-1.5">
                {installing === "installed" || installing === "restarting" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Check className="h-3.5 w-3.5" />
                      {t("aboutPreInstalled", { version: pre.prerelease.version })}
                    </span>
                    <button
                      type="button"
                      onClick={() => void restartNow()}
                      disabled={installing === "restarting"}
                      className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-foreground px-3 text-[12.5px] font-medium text-background disabled:opacity-60"
                    >
                      {installing === "restarting" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                      {t("aboutPreRestart")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void installPre(pre.prerelease!.tag)}
                    disabled={installing === "installing"}
                    className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-foreground px-3 text-[12.5px] font-medium text-background disabled:opacity-60"
                  >
                    {installing === "installing" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                    {installing === "installing" ? t("aboutPreInstalling") : t("aboutPreInstall", { version: pre.prerelease.version })}
                  </button>
                )}
                {installError && <p className="text-[11.5px] text-destructive">{installError}</p>}
              </div>
            )}
            {pre.prerelease.assets.length === 0 ? null : (
              <div className="flex flex-wrap gap-2">
                {pre.prerelease.assets
                  .filter((a) => a.recommended)
                  .map((a) => (
                    <button
                      key={a.name}
                      type="button"
                      onClick={() => void openExternal(a.url)}
                      className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-foreground px-3 text-[12.5px] font-medium text-background"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {t("aboutPreDownload", { name: a.name })}
                    </button>
                  ))}
              </div>
            )}
            {pre.prerelease.assets.some((a) => !a.recommended) && (
              <p className="text-[11.5px] text-muted-foreground">
                {t("aboutPreOthers")}:{" "}
                {pre.prerelease.assets
                  .filter((a) => !a.recommended)
                  .map((a, i) => (
                    <span key={a.name}>
                      {i > 0 ? " · " : ""}
                      <button type="button" onClick={() => void openExternal(a.url)} className="underline underline-offset-2">
                        {a.name}
                      </button>
                    </span>
                  ))}
              </p>
            )}
            <p className="text-[11.5px] text-muted-foreground">{t(data.native ? "aboutPreInstallNoteNative" : "aboutPreInstallNote")}</p>
          </div>
        )}
      </div>

      {isHost && <SelfUpdateCard />}
    </div>
  );
}

type LineProps = {
  label: string;
  icon?: React.ReactNode;
  value: string;
  href?: string;
  hrefLabel?: string;
  children: React.ReactNode;
};

/** One fact: what it is, what it says, and why that matters in small print. */
function Line({ label, icon = null, value, href, hrefLabel, children }: LineProps) {
  const tc = useT("common");
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <dt className="flex w-28 shrink-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
        {icon}
        {label}
      </dt>
      <dd className="min-w-0 flex-1">
        <span className="block truncate font-medium">{value}</span>
        <span className="block truncate text-[11px] text-muted-foreground">{children}</span>
      </dd>
      {href ? (
        <button
          type="button"
          onClick={() => void openExternal(href)}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {hrefLabel ?? tc("open")}
          <ExternalLink className="h-3 w-3" />
        </button>
      ) : null}
    </div>
  );
}
