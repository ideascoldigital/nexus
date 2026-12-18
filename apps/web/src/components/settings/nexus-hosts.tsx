"use client";

import { copyText } from "@/lib/clipboard";

/**
 * Nexus hosts panel. Spec: `specs/19-nexus-host-provisioning.md`.
 *
 * Creating a host spends real money, so the form states the size it will
 * launch, the readiness checklist explains what is missing *before* the form is
 * filled in, and a host that failed to bootstrap keeps a prominent Destroy —
 * a half-provisioned VM is still billed.
 */

import { useEffect, useState } from "react";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  X,
} from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import {
  DEFAULT_REGISTRY_HOST,
  sandboxProviderLabel,
} from "@/components/settings/cloud-credentials";
import { HostSshAccess } from "@/components/settings/host-ssh-access";
import { EndpointHostAccess } from "@/components/settings/endpoint-host-access";
import { ContextCheck } from "@/components/settings/credential-check";
import { channelOf, HOST_CHANNELS, withChannel, type HostChannel } from "@/lib/host-channel";
import {
  lastUpdateFailed,
  lastUpdateFinished,
} from "@/lib/self-update-log";
import {
  getCredentials,
  type CloudCredentialSummary,
} from "@/services/sandbox";
import { getDockerEndpoints, type DockerEndpoint } from "@/services/docker-endpoints";
import {
  HOST_IN_FLIGHT,
  HOST_REGIONS,
  HOST_SIZES,
  createHost,
  destroyHost,
  getHost,
  getHostVersion,
  getHostReadiness,
  getHosts,
  getSelfUpdateLog,
  getVersion,
  selfUpdate,
  updateHost,
  type AppVersion,
  type HostStatus,
  type NexusHostSummary,
} from "@/services/hosts";

function statusLabel(t: Translator<"settings">, status: HostStatus): string {
  return {
    pending: t("nexusHostsStatusPending"),
    provisioning: t("nexusHostsStatusProvisioning"),
    bootstrapping: t("nexusHostsStatusBootstrapping"),
    running: t("nexusHostsStatusRunning"),
    error: t("nexusHostsStatusError"),
    destroying: t("nexusHostsStatusDestroying"),
    destroyed: t("nexusHostsStatusDestroyed"),
  }[status];
}

function channelText(t: Translator<"settings">, channel: HostChannel): { label: string; detail: string } {
  return channel === "edge"
    ? { label: t("nexusHostsChannelEdge"), detail: t("nexusHostsChannelEdgeDetail") }
    : { label: t("nexusHostsChannelLatest"), detail: t("nexusHostsChannelLatestDetail") };
}

/**
 * The registry an image reference points at. Mirrors `registryHost` in
 * `@nexux/sandbox`, which the bootstrap uses for `docker login` — duplicated
 * rather than imported because this file is a client component and that package
 * pulls in the whole provisioning stack.
 */
function registryHostOf(imageRef: string): string {
  const ref = imageRef.trim().toLowerCase();
  const slash = ref.indexOf("/");
  if (slash === -1) return ref ? "docker.io" : "";
  const first = ref.slice(0, slash);
  return first.includes(".") || first.includes(":") ? first : "docker.io";
}

/** Where a saved git credential can log in — its override, else its host's. */
function credentialRegistryHost(cred: CloudCredentialSummary): string {
  return (
    cred.registryHost?.trim().toLowerCase() ||
    DEFAULT_REGISTRY_HOST[cred.provider] ||
    ""
  );
}

function StatusPill({ status }: { status: HostStatus }) {
  const busy = HOST_IN_FLIGHT.includes(status);
  const t = useT("settings");
  return (
    <Badge
      variant={
        status === "running"
          ? "secondary"
          : status === "error"
            ? "destructive"
            : "outline"
      }
      className="gap-1.5"
    >
      {busy && <Loader2 className="h-3 w-3 animate-spin" />}
      {statusLabel(t, status)}
    </Badge>
  );
}

export function NexusHostsSection() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const t = useT("settings");
  const tc = useT("common");
  const [showForm, setShowForm] = useState(false);
  const [destroyTarget, setDestroyTarget] = useState<NexusHostSummary | null>(
    null,
  );

  const { data: readiness } = useQuery({
    queryKey: ["host-readiness"],
    queryFn: getHostReadiness,
  });
  // Machines you already have, which can hold a host instead of a VM (spec 27).
  const { data: endpoints = [] } = useQuery({
    queryKey: ["docker-endpoints"],
    queryFn: getDockerEndpoints,
  });

  // A destroy in flight counts as "something is moving" on its own. The row is
  // only marked `destroying` a couple of awaits into the request, so the
  // refetch fired alongside it can still read `running` — and `running` does
  // not poll, which would strand the panel on stale data until the whole
  // terraform run finished. Keyed off the mutation rather than the data, so it
  // cannot lose that race.
  const destroying = useIsMutating({ mutationKey: ["destroy-host"] }) > 0;

  const { data: hosts = [] } = useQuery({
    queryKey: ["hosts"],
    queryFn: getHosts,
    // Provisioning takes minutes; poll only while something is moving.
    refetchInterval: (query) =>
      destroying ||
      (query.state.data ?? []).some((h) => HOST_IN_FLIGHT.includes(h.status))
        ? 5000
        : false,
  });

  const destroy = useMutation({
    mutationKey: ["destroy-host"],
    mutationFn: destroyHost,
    // `DELETE` holds open for the whole terraform run — minutes. The row is
    // already `destroying` server-side long before it answers, so refetch as
    // soon as it is sent: that is what puts the card into its spinning state
    // and starts the poll. Waiting for `onSuccess` meant the panel sat on stale
    // `running` data for the entire destroy, and if the request was dropped
    // before it resolved nothing refreshed at all until a reload.
    onMutate: () => {
      queryClient.invalidateQueries({ queryKey: ["hosts"] });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hosts"] });
      toast({ title: t("nexusHostsDestroyed") });
    },
    onError: (err: Error) => {
      // A failed destroy leaves the row at `error` with the reason on it —
      // worth showing, and the panel would otherwise keep rendering the
      // pre-destroy status.
      queryClient.invalidateQueries({ queryKey: ["hosts"] });
      toast({
        title: t("nexusHostsDestroyFailed"),
        description: err.message,
        variant: "destructive",
      });
    },
  });

  // A host creating hosts is confusing and almost certainly unintended — but
  // updating *itself* is exactly what someone standing on the host wants.
  if (readiness?.isHost) {
    // VM and endpoint hosts update themselves the same way: a note in
    // /host-control that a root-side helper acts on — a systemd unit on a VM,
    // the stack's updater service on an endpoint (spec 27 phase 5).
    return <SelfUpdateCard />;
  }

  // Two ways to get a machine: a cloud VM (terraform + a cloud credential),
  // or a Docker endpoint you already have (spec 27). Either is enough; the
  // tailnet key is required by both, because it is each host's only door.
  const blockers: string[] = [];
  const vmReady = Boolean(readiness?.terraformInstalled && readiness?.hasCloudCredential);
  const endpointReady = endpoints.length > 0;
  if (readiness && !vmReady && !endpointReady) {
    blockers.push(
      !readiness.terraformInstalled
        ? t("nexusHostsBlockerNoTerraform")
        : t("nexusHostsBlockerNoCredential"),
    );
  }
  if (readiness && !readiness.hasTailscaleCredential) {
    blockers.push(t("nexusHostsBlockerNoTailscale"));
  }
  const canCreate = blockers.length === 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Server className="h-5 w-5" />
          {t("nexusHostsTitle")}
        </CardTitle>
        <CardDescription>
          {t("nexusHostsDescription")}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        {blockers.length > 0 && (
          <div className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
            <p className="text-sm font-medium">{t("nexusHostsBeforeCreate")}</p>
            <ul className="space-y-1">
              {blockers.map((b) => (
                <li
                  key={b}
                  className="text-sm text-muted-foreground flex gap-1.5"
                >
                  <X className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
                  {b}
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground pt-1">
              {t.rich("nexusHostsTailscaleKeyNote", undefined, { b: (c) => <strong>{c}</strong> })}
            </p>
          </div>
        )}

        {hosts.length > 0 && (
          <div className="space-y-2">
            {hosts.map((host) => (
              <HostRow
                key={host.id}
                host={host}
                onDestroy={() => setDestroyTarget(host)}
                destroying={destroy.isPending}
              />
            ))}
          </div>
        )}

        {showForm ? (
          <CreateHostForm
            defaultImage={readiness?.defaultImage ?? ""}
            endpoints={endpoints}
            vmReady={vmReady}
            onDone={() => {
              setShowForm(false);
              queryClient.invalidateQueries({ queryKey: ["hosts"] });
            }}
            onCancel={() => setShowForm(false)}
          />
        ) : (
          <Button onClick={() => setShowForm(true)} disabled={!canCreate}>
            <Plus className="h-4 w-4 mr-1.5" />
            {t("nexusHostsCreateAHost")}
          </Button>
        )}
      </CardContent>

      <AlertDialog
        open={destroyTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDestroyTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("nexusHostsDestroyTitle", { name: destroyTarget?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {destroyTarget?.provider === "docker-endpoint" ? (
                <>
                  {t.rich(
                    "nexusHostsDestroyEndpointBody",
                    { region: destroyTarget.region },
                    { b: (c) => <strong>{c}</strong> },
                  )}
                </>
              ) : (
                <>
                  {t("nexusHostsDestroyVmBody", { size: destroyTarget?.size ?? "" })}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (destroyTarget) destroy.mutate(destroyTarget.id);
                setDestroyTarget(null);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("nexusHostsDestroyHost")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** One line naming a build, e.g. `v0.5.0 · a1b2c3d · built 2 Aug 2026`. */
function describeVersion(t: Translator<"settings">, v: AppVersion): string {
  const parts = [`v${v.version}`];
  if (v.gitSha) parts.push(v.gitSha.slice(0, 7));
  if (v.builtAt) {
    const d = new Date(v.builtAt);
    if (!Number.isNaN(d.getTime())) parts.push(t("nexusHostsBuilt", { date: d.toLocaleDateString(t.locale) }));
  }
  return parts.join(" · ");
}

/** A comparable identity: any component changing means a different build. */
function buildKey(v: AppVersion | null | undefined): string {
  return v ? `${v.version}|${v.gitSha ?? ""}|${v.builtAt ?? ""}` : "";
}

/**
 * What Settings shows when the install *is* the host: no create form, and the
 * one action that belongs here — pulling a newer image of itself.
 *
 * The app restarts as part of the update, so the *request* can never report
 * success — it is the last thing this page sees before the process goes away.
 * Completion is detected instead by polling the updater's log for a
 * "finished" stamp newer than the one captured at click time, then comparing
 * the build identity (/api/version) from before and after: changed means
 * updated, unchanged means the pull found nothing newer.
 */
export function SelfUpdateCard() {
  const { toast } = useToast();
  const t = useT("settings");
  const tc = useT("common");
  const queryClient = useQueryClient();
  const [showLog, setShowLog] = useState(false);
  // Set while an accepted update runs; holds what "before" looked like so
  // completion registers as a change rather than as the stamp a past update
  // already left in the append-only log.
  const [pending, setPending] = useState<{
    finishedBefore: string | null;
    buildBefore: string;
    startedAt: number;
  } | null>(null);

  const { data: version } = useQuery({
    queryKey: ["app-version"],
    queryFn: getVersion,
  });

  const { data, dataUpdatedAt } = useQuery({
    queryKey: ["self-update-log"],
    queryFn: getSelfUpdateLog,
    // While an update runs the app drops out and comes back; keep knocking —
    // interval refetches carry on through the failed fetches in between.
    refetchInterval: pending ? 4000 : false,
  });

  useEffect(() => {
    if (!pending) return;
    const finished = lastUpdateFinished(data?.log ?? null);
    if (finished && finished !== pending.finishedBefore) {
      // Reacting to polled server state is exactly what this effect is for:
      // completion only ever arrives as new log content, never as an event.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPending(null);
      if (lastUpdateFailed(data?.log ?? null)) {
        setShowLog(true);
        toast({
          title: t("nexusHostsUpdateFailed"),
          description: t("nexusHostsUpdateFailedDesc"),
          variant: "destructive",
        });
        return;
      }
      // The pull ran; whether it replaced the app is what the build identity
      // answers. Fetched directly rather than via the cache, which still
      // holds the pre-update answer.
      void getVersion().then((v) => {
        queryClient.invalidateQueries({ queryKey: ["app-version"] });
        // The statusbar reads its own copy of the build identity and its
        // update badge, neither through this cache: a finished update that
        // left them alone showed the new version in this card and the old one
        // in the bar underneath it.
        window.dispatchEvent(new Event("nexux:build-changed"));
        if (buildKey(v) !== pending.buildBefore) {
          toast({
            title: t("nexusHostsUpdateFinished"),
            description: v
              ? t("nexusHostsNowRunning", { version: describeVersion(t, v) })
              : t("nexusHostsRestartedNewImage"),
          });
        } else {
          toast({
            title: t("nexusHostsUpToDate"),
            description: t("nexusHostsUpToDateDesc"),
          });
        }
      });
      return;
    }
    // The updater normally finishes in a couple of minutes; long past that,
    // stop claiming progress and point at the evidence instead.
    if (Date.now() - pending.startedAt > 15 * 60 * 1000) {
      setPending(null);
      setShowLog(true);
      toast({
        title: t("nexusHostsNoConfirmation"),
        description: t("nexusHostsNoConfirmationDesc"),
        variant: "destructive",
      });
    }
  }, [pending, data, dataUpdatedAt, queryClient, toast, t]);

  // A channel picked but not yet confirmed — switching pulls and restarts.
  const [switchTo, setSwitchTo] = useState<HostChannel | null>(null);
  const update = useMutation({
    mutationFn: (channel?: HostChannel) => selfUpdate(channel),
    onSuccess: (res) => {
      setSwitchTo(null);
      toast({
        title: res.ok ? t("nexusHostsUpdating") : t("nexusHostsCouldNotUpdate"),
        description: res.message,
        variant: res.ok ? undefined : "destructive",
      });
      if (res.ok) {
        setPending({
          finishedBefore: lastUpdateFinished(data?.log ?? null),
          buildBefore: buildKey(version),
          startedAt: Date.now(),
        });
      }
    },
    onError: (err: Error) =>
      toast({
        title: t("nexusHostsCouldNotUpdate"),
        description: err.message,
        variant: "destructive",
      }),
  });

  const busy = update.isPending || pending !== null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Server className="h-5 w-5" />
          {t("nexusHostsThisHostTitle")}
        </CardTitle>
        <CardDescription>
          {t("nexusHostsThisHostDescription")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {t.rich(
            version === null ? "nexusHostsRunningUnknown" : "nexusHostsRunning",
            { build: version ? describeVersion(t, version) : "…" },
            { v: (c) => <span className="font-mono text-foreground">{c}</span> },
          )}
        </p>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t("nexusHostsReleaseChannel")}</span>
            <div className="flex rounded-md border p-0.5" role="group" aria-label={t("nexusHostsReleaseChannel")}>
              {HOST_CHANNELS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  title={channelText(t, c.value).detail}
                  disabled={busy || !data?.image}
                  onClick={() => setSwitchTo(c.value === data?.channel ? null : c.value)}
                  className={`rounded px-2.5 py-0.5 text-xs transition-colors disabled:opacity-50 ${
                    (switchTo ?? data?.channel) === c.value
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {channelText(t, c.value).label}
                </button>
              ))}
            </div>
            {data?.image ? (
              <span className="truncate font-mono text-xs text-muted-foreground">{data.image}</span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {t("nexusHostsEnableSwitching")}
              </span>
            )}
          </div>
          {switchTo && data?.image && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-xs">
              <span className="text-muted-foreground">
                {t.rich(
                  "nexusHostsSwitchTo",
                  { image: withChannel(data.image, switchTo) },
                  { code: (c) => <code className="font-mono">{c}</code> },
                )}
                {switchTo === "latest" && ` ${t("nexusHostsEdgeWarning")}`}
              </span>
              <Button size="sm" className="h-6 px-2 text-xs" disabled={busy} onClick={() => update.mutate(switchTo)}>
                {t("nexusHostsSwitch")}
              </Button>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={busy} onClick={() => setSwitchTo(null)}>
                {tc("cancel")}
              </Button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button onClick={() => update.mutate(undefined)} disabled={busy}>
            {busy ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-1.5" />
            )}
            {pending ? t("nexusHostsUpdatingEllipsis") : t("nexusHostsUpdateThisHost")}
          </Button>
          {data?.log && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowLog((v) => !v)}
            >
              {showLog ? t("nexusHostsHideLastUpdate") : t("nexusHostsShowLastUpdate")}
            </Button>
          )}
        </div>

        <p className="text-sm text-muted-foreground">
          {pending
            ? t("nexusHostsUpdatingNote")
            : t("nexusHostsCheckingNote")}
        </p>

        {showLog && data?.log && (
          <pre className="max-h-64 overflow-auto rounded bg-muted p-3 text-xs whitespace-pre-wrap">
            {data.log}
          </pre>
        )}
      </CardContent>
    </Card>
  );
}

function HostRow({
  host,
  onDestroy,
  destroying,
}: {
  host: NexusHostSummary;
  onDestroy: () => void;
  destroying: boolean;
}) {
  const { toast } = useToast();
  const t = useT("settings");
  const tc = useT("common");
  const [showLog, setShowLog] = useState(false);
  // Kept in state rather than refetched: the pull's output exists only in the
  // response to the request that caused it.
  const [updateLog, setUpdateLog] = useState<string | null>(null);
  const qc = useQueryClient();
  // A channel picked but not yet confirmed — switching pulls and restarts.
  const [switchTo, setSwitchTo] = useState<HostChannel | null>(null);
  const channel = channelOf(host.imageRef);
  const busy = HOST_IN_FLIGHT.includes(host.status);

  // Only fetched while the row is moving or the user opened the log — it is the
  // one field big enough to matter on a poll.
  const { data: detail } = useQuery({
    queryKey: ["host", host.id],
    queryFn: () => getHost(host.id),
    enabled: busy || showLog,
    refetchInterval: busy ? 5000 : false,
  });

  // Pull a newer image and restart the stack, over the SSH access provisioning
  // already set up. Unlike the host's own button this side has a shell, so it
  // reports what the pull actually did.
  const update = useMutation({
    mutationFn: (channel?: HostChannel) => updateHost(host.id, channel),
    onSuccess: (res) => {
      setUpdateLog(res.log ?? null);
      setSwitchTo(null);
      // A channel switch changes the row's image.
      void qc.invalidateQueries({ queryKey: ["hosts"] });
      void qc.invalidateQueries({ queryKey: ["host-version", host.id] });
      toast({
        title: !res.ok
          ? t("nexusHostsUpdateFailed")
          : res.updated === false
            ? t("nexusHostsUpToDate")
            : t("nexusHostsHostUpdated"),
        description: res.message,
        variant: res.ok ? undefined : "destructive",
      });
    },
    onError: (err: Error) =>
      toast({
        title: t("nexusHostsUpdateHostFailed"),
        description: err.message,
        variant: "destructive",
      }),
  });

  // Asked of the host itself: an update from its own dashboard leaves this
  // side's records behind (lib/host-version.ts).
  const { data: running } = useQuery({
    queryKey: ["host-version", host.id],
    queryFn: () => getHostVersion(host.id),
    enabled: host.status === "running",
    staleTime: 10 * 60 * 1000,
  });
  const behind = Boolean(running?.reachable && running.behind);

  const url = host.tailscaleIp ? `http://${host.tailscaleIp}:3030` : null;
  const onEndpoint = host.provider === "docker-endpoint";

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium">{host.name}</span>
            <StatusPill status={host.status} />
          </div>
          <p className="text-sm text-muted-foreground">
            {host.provider} · {host.region} · {host.size}
          </p>
          {running?.reachable && (
            <p className="text-sm">
              <span className="text-muted-foreground">{t("nexusHostsRunsVersion")} </span>
              <span className="font-mono">v{running.current}</span>
              {behind && running.latest && (
                <span className="font-medium text-amber-500"> · {t("nexusHostsVersionAvailable", { version: running.latest })}</span>
              )}
            </p>
          )}
          {/* Which image the host runs — the tag Update pulls. Whether a newer
              build of it exists is what the Update button answers. */}
          <div className="flex min-w-0 items-center gap-2">
            {/* Release channel: the tag Update pulls. Stable = release tags,
                Edge = every merge to main (host-channel.ts). */}
            <div className="flex shrink-0 rounded-md border p-0.5" role="group" aria-label={t("nexusHostsReleaseChannel")}>
              {HOST_CHANNELS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  title={channelText(t, c.value).detail}
                  disabled={host.status !== "running" || update.isPending}
                  onClick={() => setSwitchTo(c.value === channel ? null : c.value)}
                  className={`rounded px-2 py-0.5 text-xs transition-colors disabled:opacity-50 ${
                    (switchTo ?? channel) === c.value
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {channelText(t, c.value).label}
                </button>
              ))}
            </div>
            <p
              className="text-xs font-mono text-muted-foreground truncate"
              title={host.imageRef}
            >
              {host.imageRef}
            </p>
          </div>
          {switchTo && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-xs">
              <span className="text-muted-foreground">
                {t.rich(
                  "nexusHostsPull",
                  { image: withChannel(host.imageRef, switchTo) },
                  { code: (c) => <code className="font-mono">{c}</code> },
                )}
                {switchTo === "latest" && ` ${t("nexusHostsEdgeWarning")}`}
              </span>
              <Button size="sm" className="h-6 px-2 text-xs" disabled={update.isPending} onClick={() => update.mutate(switchTo)}>
                {update.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : t("nexusHostsSwitch")}
              </Button>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={update.isPending} onClick={() => setSwitchTo(null)}>
                {tc("cancel")}
              </Button>
            </div>
          )}
          {url ? (
            <div className="flex items-center gap-2 pt-1">
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="text-sm font-mono text-primary hover:underline"
              >
                {url}
              </a>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  void copyText(url);
                  toast({ title: t("nexusHostsAddressCopied") });
                }}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant={behind ? "default" : "outline"}
            size="sm"
            onClick={() => update.mutate(undefined)}
            // Only a running host has a stack to pull into; anything else is
            // still being built or taken down.
            disabled={host.status !== "running" || update.isPending}
            title={t("nexusHostsUpdateTitle")}
          >
            {update.isPending ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-1.5" />
            )}
            {t("nexusHostsUpdate")}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={onDestroy}
            disabled={destroying || host.status === "destroying"}
          >
            <Trash2 className="h-4 w-4 mr-1.5" />
            {t("nexusHostsDestroy")}
          </Button>
        </div>
      </div>

      {/* Only ever the last update's output, and only after one has run here —
          enough to see whether the pull found a newer image. */}
      {updateLog && (
        <pre className="max-h-48 overflow-auto rounded bg-muted p-3 text-xs whitespace-pre-wrap">
          {updateLog}
        </pre>
      )}

      {host.status === "running" && (
        <>
          <p className="text-sm text-muted-foreground flex gap-1.5">
            <Check className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600" />
            {t("nexusHostsOpenBackup")}
          </p>
          {onEndpoint ? <EndpointHostAccess host={host} /> : <HostSshAccess host={host} />}
        </>
      )}

      {/* A failed host is the case where access matters most — the bootstrap
          log in the UI is a tail, and the rest of the story is on the machine. */}
      {host.status === "error" &&
        (onEndpoint ? (
          <EndpointHostAccess host={host} />
        ) : (
          (host.publicIp || host.tailscaleIp) && <HostSshAccess host={host} />
        ))}

      {host.error && (
        <p className="text-sm text-destructive flex gap-1.5">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          {host.error}
        </p>
      )}

      {(busy || host.status === "error") && (
        <div className="space-y-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowLog((v) => !v)}
            className="h-7 px-2 text-xs"
          >
            {showLog ? t("nexusHostsHideLog") : t("nexusHostsShowLog")}
          </Button>
          {showLog && (
            <pre className="max-h-64 overflow-auto rounded bg-muted p-3 text-xs whitespace-pre-wrap">
              {detail?.log?.trim() || t("nexusHostsWaitingOutput")}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Picks which saved credential provisions this host. Leaving it unset is
 * valid — the server falls back to the oldest credential of that provider —
 * so the field only matters once more than one key is saved.
 */
function CredentialField({
  id,
  label,
  credentials,
  value,
  onChange,
  empty,
  hint,
  optional = false,
  showProvider = false,
}: {
  id: string;
  label: string;
  credentials: CloudCredentialSummary[];
  value: string | null;
  onChange: (credentialId: string | null) => void;
  empty: string;
  hint?: string;
  /** Offers a "None" entry — for a credential that is not always needed. */
  optional?: boolean;
  /** Names the git host each token belongs to — GitHub and GitLab both fit. */
  showProvider?: boolean;
}) {
  // An id is opaque, so "no credential" needs a value of its own rather than
  // the empty string, which Base UI treats as nothing selected.
  const NONE = "__none__";
  const t = useT("settings");
  const tc = useT("common");

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {credentials.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <Select
          value={value ?? (optional ? NONE : credentials[0].id)}
          onValueChange={(v) => v && onChange(v === NONE ? null : v)}
        >
          <SelectTrigger id={id} className="w-full">
            {/* The value is an opaque id; Base UI renders it verbatim unless
                the label is looked up here. */}
            <SelectValue>
              {(v) => {
                const cred = credentials.find((c) => c.id === v);
                return (
                  <span className="truncate">
                    {v === NONE
                      ? tc("none")
                      : !cred
                        ? t("nexusHostsSelect")
                        : showProvider
                          ? `${cred.name} · ${sandboxProviderLabel(cred.provider)}`
                          : cred.name}
                  </span>
                );
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {optional && <SelectItem value={NONE}>{tc("none")}</SelectItem>}
            {credentials.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
                {showProvider ? ` · ${sandboxProviderLabel(c.provider)}` : ""}
                {c.hint ? ` · ${c.hint}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

function CreateHostForm({
  defaultImage,
  endpoints,
  vmReady,
  onDone,
  onCancel,
}: {
  defaultImage: string;
  endpoints: DockerEndpoint[];
  /** Terraform and a cloud credential are both there. */
  vmReady: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { toast } = useToast();
  const t = useT("settings");
  const tc = useT("common");
  const [name, setName] = useState("nexus-host");
  // Start where the user can actually create one: a VM when that is set up,
  // otherwise their first endpoint.
  const [provider, setProvider] = useState<"civo" | "aws" | "docker-endpoint">(
    vmReady || endpoints.length === 0 ? "civo" : "docker-endpoint",
  );
  const [dockerEndpointId, setDockerEndpointId] = useState<string | null>(
    endpoints[0]?.id ?? null,
  );
  const onEndpoint = provider === "docker-endpoint";
  const endpoint = endpoints.find((e) => e.id === dockerEndpointId) ?? null;
  const [region, setRegion] = useState(HOST_REGIONS.civo[0]);
  const [size, setSize] = useState(HOST_SIZES.civo[2].value);
  const [imageRef, setImageRef] = useState(defaultImage);
  const [pullEmbeddingModel, setPullEmbeddingModel] = useState(true);
  // null = "let the server pick the oldest saved credential for the provider",
  // which is what creating a host did before this picker existed.
  const [credentialId, setCredentialId] = useState<string | null>(null);
  const [tailscaleCredentialId, setTailscaleCredentialId] = useState<
    string | null
  >(null);
  const [registryCredentialId, setRegistryCredentialId] = useState<
    string | null
  >(null);

  const { data: credentials = [] } = useQuery({
    queryKey: ["credentials"],
    queryFn: getCredentials,
  });

  const cloudCredentials = credentials.filter((c) => c.provider === provider);
  const tailscaleCredentials = credentials.filter(
    (c) => c.provider === "tailscale",
  );
  // A git host's token is also its container registry's docker password, so the
  // picker offers the credentials that can log in to the registry *this* image
  // lives on — ghcr.io for GitHub, registry.gitlab.com for GitLab, or whatever
  // host was set on a credential for a self-hosted install.
  const imageRegistry = registryHostOf(imageRef);
  const registryCredentials = credentials.filter(
    (c) => credentialRegistryHost(c) === imageRegistry,
  );
  // Docker Hub is not something a saved git token logs in to; offering a picker
  // there would only invite a credential that cannot work.
  const needsRegistryLogin = imageRegistry !== "" && imageRegistry !== "docker.io";

  const create = useMutation({
    mutationFn: createHost,
    onSuccess: () => {
      toast({
        title: t("nexusHostsCreating"),
        description: t("nexusHostsCreatingDesc"),
      });
      onDone();
    },
    onError: (err: Error) =>
      toast({
        title: t("nexusHostsCreateFailed"),
        description: err.message,
        variant: "destructive",
      }),
  });

  // Base UI's Select emits null when a selection is cleared; every field here
  // is required, so a null is ignored rather than written as an empty value.
  const onProviderChange = (value: string | null) => {
    if (value === "docker-endpoint") {
      setProvider(value);
      setCredentialId(null);
      return;
    }
    if (value !== "civo" && value !== "aws") return;
    const p = value;
    setProvider(p);
    // Region and size are provider-specific; carrying them over would send
    // values the other provider's Terraform module rejects.
    setRegion(HOST_REGIONS[p][0]);
    setSize(HOST_SIZES[p][2].value);
    // A Civo key cannot launch an EC2 instance: clear the selection so the
    // picker never shows a credential the other provider would reject.
    setCredentialId(null);
  };

  const sizeLabel = onEndpoint
    ? ""
    : (HOST_SIZES[provider as "civo" | "aws"].find((s) => s.value === size)?.label ?? size);

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="host-name">{tc("name")}</Label>
          <Input
            id="host-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="nexus-host"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="host-provider">{t("nexusHostsProvider")}</Label>
          <Select value={provider} onValueChange={onProviderChange}>
            <SelectTrigger id="host-provider" className="w-full">
              <SelectValue>
                {(v) =>
                  v === "docker-endpoint" ? t("nexusHostsDockerEndpoint") : v === "aws" ? "AWS EC2" : "Civo"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="civo">Civo</SelectItem>
              <SelectItem value="aws">AWS EC2</SelectItem>
              {endpoints.length > 0 && (
                <SelectItem value="docker-endpoint">{t("nexusHostsDockerEndpointOption")}</SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>

        {onEndpoint && (
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="host-endpoint">{t("nexusHostsMachine")}</Label>
            <Select
              value={dockerEndpointId ?? ""}
              onValueChange={(v) => v && setDockerEndpointId(v)}
            >
              <SelectTrigger id="host-endpoint" className="w-full">
                <SelectValue>
                  {(v) => endpoints.find((e) => e.id === v)?.name ?? t("nexusHostsPickEndpoint")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {endpoints.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name} · {e.host.replace(/^ssh:\/\//, "")}
                    {e.arch ? ` · ${e.arch}` : ""}
                    {e.memTotalMb != null ? ` · ${Math.round(e.memTotalMb / 1024)} GB RAM` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {!onEndpoint && (<>
        <div className="space-y-2">
          <Label htmlFor="host-region">{t("nexusHostsRegion")}</Label>
          <Select
            value={region}
            onValueChange={(v) => v && setRegion(v)}
          >
            <SelectTrigger id="host-region" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HOST_REGIONS[provider as "civo" | "aws"].map((r) => (
                <SelectItem key={r} value={r}>
                  {r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="host-size">{t("nexusHostsSize")}</Label>
          <Select value={size} onValueChange={(v) => v && setSize(v)}>
            <SelectTrigger id="host-size" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HOST_SIZES[provider as "civo" | "aws"].map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        </>)}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {!onEndpoint && (
          <CredentialField
            id="host-credential"
            label={t("nexusHostsCloudCredential", { provider: provider === "aws" ? "AWS" : "Civo" })}
            credentials={cloudCredentials}
            value={credentialId}
            onChange={setCredentialId}
            empty={t("nexusHostsNoCloudCredential", { provider: provider === "aws" ? "AWS" : "Civo" })}
          />
        )}
        <CredentialField
          id="host-tailscale-credential"
          label={t("nexusHostsTailscaleKey")}
          credentials={tailscaleCredentials}
          value={tailscaleCredentialId}
          onChange={setTailscaleCredentialId}
          empty={t("nexusHostsNoTailscaleKey")}
        />
      </div>
      <ContextCheck
        credentialId={tailscaleCredentialId ?? tailscaleCredentials[0]?.id ?? null}
        label={t("nexusHostsCheckTailscale")}
      />

      <div className="space-y-2">
        <Label htmlFor="host-image">{t("nexusHostsImage")}</Label>
        <Input
          id="host-image"
          value={imageRef}
          onChange={(e) => setImageRef(e.target.value)}
          className="font-mono text-sm"
        />
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span>{t("nexusHostsChannel")}</span>
          {HOST_CHANNELS.map((c) => (
            <button
              key={c.value}
              type="button"
              onClick={() => setImageRef(withChannel(imageRef || defaultImage, c.value))}
              className={`underline-offset-2 hover:underline ${channelOf(imageRef) === c.value ? "font-medium text-foreground" : ""}`}
              title={channelText(t, c.value).detail}
            >
              {channelText(t, c.value).label}
            </button>
          ))}
          <span>{t("nexusHostsPulledAtBoot")}</span>
        </p>
      </div>

      {needsRegistryLogin && (
        <CredentialField
          id="host-registry-credential"
          label={t("nexusHostsRegistryCredential", { registry: imageRegistry })}
          credentials={registryCredentials}
          value={registryCredentialId}
          onChange={setRegistryCredentialId}
          optional
          showProvider
          empty={t("nexusHostsNoRegistryToken", { registry: imageRegistry })}
          hint={t("nexusHostsRegistryHint", { registry: imageRegistry })}
        />
      )}
      {needsRegistryLogin && (
        <ContextCheck
          credentialId={registryCredentialId}
          image={imageRef.trim()}
          label={t("nexusHostsCheckPull")}
        />
      )}

      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Label className="text-base font-medium">
            {t("nexusHostsInstallEmbedding")}
          </Label>
          <p className="text-sm text-muted-foreground">
            {t("nexusHostsInstallEmbeddingDesc")}
          </p>
        </div>
        <Switch
          checked={pullEmbeddingModel}
          onCheckedChange={setPullEmbeddingModel}
        />
      </div>

      {onEndpoint ? (
        <p className="text-sm text-muted-foreground">
          {t.rich(
            "nexusHostsEndpointNote",
            { endpoint: endpoint?.name ?? t("nexusHostsTheEndpoint") },
            { b: (c) => <strong>{c}</strong> },
          )}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t.rich("nexusHostsVmNote", { size: sizeLabel, provider }, { b: (c) => <strong>{c}</strong> })}
        </p>
      )}

      <div className="flex gap-2">
        <Button
          onClick={() =>
            create.mutate({
              name,
              provider,
              dockerEndpointId: onEndpoint ? dockerEndpointId : null,
              credentialId: onEndpoint ? null : credentialId,
              tailscaleCredentialId,
              registryCredentialId: needsRegistryLogin
                ? registryCredentialId
                : null,
              region,
              size,
              imageRef,
              pullEmbeddingModel,
            })
          }
          disabled={
            !name.trim() || !imageRef.trim() || create.isPending || (onEndpoint && !dockerEndpointId)
          }
        >
          {create.isPending && (
            <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
          )}
          {t("nexusHostsCreateHost")}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={create.isPending}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}
