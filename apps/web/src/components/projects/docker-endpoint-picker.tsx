"use client";

import { useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Check, Container, Laptop } from "lucide-react";

import { useT } from "@/i18n/provider";
import { getDockerEndpoints, getHostEndpointKey } from "@/services/docker-endpoints";

/**
 * Which Docker a local sandbox runs on (spec 26): this machine, or another
 * one's daemon added in Settings → Cloud. Renders nothing until an endpoint
 * exists, so the common case — one machine — sees no new choice at all.
 */
export function DockerEndpointPicker({
  value,
  onChange,
  mountOnlyRepos,
  title,
  description,
}: {
  value: string | null;
  onChange: (endpointId: string | null) => void;
  /** Repos with a local folder and no clone URL — another machine can't see them. */
  mountOnlyRepos: string[];
  /** The picker is used for sandboxes and for bots; each says what it means. */
  title?: string;
  description?: ReactNode;
}) {
  const t = useT("sandboxes");
  const endpoints = useQuery({
    queryKey: ["docker-endpoints"],
    queryFn: getDockerEndpoints,
  });
  // A Nexus host has no Docker of its own (spec 27 phase 6): "This machine"
  // is not an option there, and an endpoint is the only way to run locally.
  const host = useQuery({ queryKey: ["host-endpoint-key"], queryFn: getHostEndpointKey });
  const isHost = host.data?.isHost ?? false;
  const list = endpoints.data ?? [];
  useEffect(() => {
    if (isHost && value === null && list.length > 0 && mountOnlyRepos.length === 0) onChange(list[0].id);
  }, [isHost, value, list, mountOnlyRepos.length, onChange]);

  if (list.length === 0) {
    return isHost ? (
      <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5 text-xs text-muted-foreground">
        {t.rich("dockerPickerHostNoDocker", undefined, {
          link: (c) => (
            <Link href="/settings?tab=cloud" className="underline underline-offset-2">
              {c}
            </Link>
          ),
        })}
      </p>
    ) : null;
  }

  // Only another machine cannot see this one's folders. A daemon behind a
  // socket here is on this machine, so a mount-only repo does not rule it out
  // — whether its filesystem is really shared is what the endpoint's health
  // check reports (D-85).
  const mountOnly = mountOnlyRepos.length > 0;
  const options = [
    ...(isHost
      ? []
      : [{ id: null as string | null, name: t("dockerPickerThisMachine"), detail: t("dockerPickerThisMachineDetail"), icon: Laptop, disabled: false }]),
    ...list.map((ep) => ({
      id: ep.id as string | null,
      name: ep.name,
      detail: [
        ep.kind === "remote" ? ep.host.replace(/^ssh:\/\//, "") : ep.host,
        ep.kind === "local" ? t("dockerPickerOnThisMachine") : null,
        ep.arch,
        ep.memTotalMb != null ? t("dockerPickerRam", { gb: Math.round(ep.memTotalMb / 1024) }) : null,
        ep.lastError ? t("dockerPickerLastCheckFailed") : null,
      ]
        .filter(Boolean)
        .join(" · "),
      icon: Container,
      disabled: mountOnly && ep.kind === "remote",
    })),
  ];

  return (
    <div className="space-y-2">
      <div>
        <h4 className="text-xs font-medium">{title ?? t("dockerPickerTitle")}</h4>
        <p className="text-[11px] text-muted-foreground">
          {description ?? t("dockerPickerDescription")}{" "}
          <Link href="/settings?tab=cloud" className="underline underline-offset-2">
            {t("dockerPickerManage")}
          </Link>
        </p>
      </div>
      <div className="grid gap-2">
        {options.map((o) => {
          const selected = value === o.id;
          return (
            <button
              key={o.id ?? "this-machine"}
              type="button"
              disabled={o.disabled}
              onClick={() => onChange(o.id)}
              className={`flex items-start gap-3 rounded-lg border p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                selected
                  ? "border-primary/60 bg-primary/10"
                  : "border-border/60 bg-muted/20 hover:border-border"
              }`}
            >
              <o.icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-primary" : "text-muted-foreground"}`}
              />
              <span className="min-w-0">
                <span className="block text-xs font-medium">{o.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {o.detail}
                </span>
              </span>
              {selected && <Check className="ml-auto h-4 w-4 shrink-0 text-primary" />}
            </button>
          );
        })}
      </div>
      {mountOnly && list.some((ep) => ep.kind === "remote") && (
        <p className="text-[11px] text-amber-300/90">
          {t("dockerPickerMountOnly", { count: mountOnlyRepos.length, repos: mountOnlyRepos.join(", ") })}
        </p>
      )}
    </div>
  );
}
