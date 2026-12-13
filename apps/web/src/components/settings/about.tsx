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
import { AppWindow, Check, ExternalLink, GitBranch, Loader2, RefreshCw, Scale, ShieldAlert } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import type { AppVersion } from "@/app/api/version/route";
import { REPO, REPO_URL } from "@/lib/repo";
import { checkUpdates, openExternal, type UpdateStatus } from "@/services/updates";

/** A dev checkout has no build date; a release image does. */
function builtWhen(builtAt: string | null): string {
  if (!builtAt) return "Not a packaged build — running from source";
  const d = new Date(builtAt);
  return Number.isNaN(d.getTime()) ? builtAt : `Built ${d.toLocaleString()}`;
}

export function AboutSection() {
  const { data, isLoading } = useQuery({
    queryKey: ["app-version"],
    queryFn: async (): Promise<AppVersion> => {
      const res = await fetch("/api/version", { cache: "no-store" });
      if (!res.ok) throw new Error("Could not read this build's version");
      return res.json();
    },
  });

  // Not on load: an update check reaches GitHub, and opening About should not.
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<UpdateStatus | null | undefined>(undefined);
  const check = async () => {
    setChecking(true);
    setChecked(await checkUpdates(true));
    setChecking(false);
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
          <p className="text-[12.5px] text-muted-foreground">
            AI teammates with a computer of their own, running on your machine.
          </p>
        </div>
      </div>

      <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border text-[13px]">
        <Line label="Version" value={`v${data.version}`} href={data.releaseUrl} hrefLabel="Release notes">
          {builtWhen(data.builtAt)}
        </Line>
        <Line
          label="Commit"
          value={data.gitSha ? data.gitSha.slice(0, 10) : "unknown"}
          href={data.commitUrl ?? undefined}
          hrefLabel="View on GitHub"
        >
          {data.gitSha ? "The exact code this build was made from" : "No git metadata in this build"}
        </Line>
        <Line label="Running as" value={data.native ? "Desktop app" : "Browser"}>
          {data.image ? `Serving from ${data.image}` : "This machine serves the pages you are reading"}
        </Line>
        <Line label="License" value={data.license} href={`${REPO_URL}/blob/main/LICENSE`} hrefLabel="Read it">
          Yours to run and change; serving a modified Nexus to others means offering them its source
        </Line>
        {/* The AGPL asks a network operator to put the source within reach of
            the people using it. The repository line above is that link, and
            this is the sentence that goes with it. */}
        <Line label="Warranty" value="None" href={`${REPO_URL}#no-warranty--you-are-the-operator`} hrefLabel="What that means">
          The bots act with your sign-ins and your money — you are the one operating them
        </Line>
        <Line label="Repository" value={REPO} href={REPO_URL} hrefLabel="Open">
          Issues, releases and the code itself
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
          Check for updates
        </button>
        {checked === undefined ? null : behind ? (
          <p className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
            <span className="font-medium">Version {checked.latest} is out.</span>
            <button
              type="button"
              onClick={() => void openExternal(checked.url)}
              className="inline-flex items-center gap-1 underline underline-offset-2"
            >
              What changed
              <ExternalLink className="h-3 w-3" />
            </button>
            {data.native ? (
              <span className="text-muted-foreground">· the badge in the statusbar installs it</span>
            ) : (
              <span className="text-muted-foreground">· update the image this host runs</span>
            )}
          </p>
        ) : checked === null ? (
          <p className="text-[12.5px] text-muted-foreground">
            Could not reach GitHub to compare. Nothing is wrong with this install.
          </p>
        ) : (
          <p className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
            <Check className="h-3.5 w-3.5" />
            Up to date — v{data.version} is the newest release.
          </p>
        )}
      </div>
    </div>
  );
}

type LineProps = {
  label: string;
  value: string;
  href?: string;
  hrefLabel?: string;
  children: React.ReactNode;
};

/** One fact: what it is, what it says, and why that matters in small print. */
function Line({ label, value, href, hrefLabel, children }: LineProps) {
  const icon =
    label === "License" ? (
      <Scale className="h-3.5 w-3.5" />
    ) : label === "Repository" ? (
      <GitBranch className="h-3.5 w-3.5" />
    ) : label === "Running as" ? (
      <AppWindow className="h-3.5 w-3.5" />
    ) : label === "Warranty" ? (
      <ShieldAlert className="h-3.5 w-3.5" />
    ) : null;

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
          {hrefLabel ?? "Open"}
          <ExternalLink className="h-3 w-3" />
        </button>
      ) : null}
    </div>
  );
}
