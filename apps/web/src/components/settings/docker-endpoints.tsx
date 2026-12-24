"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";
import { Check, Container, Copy, FlaskConical, KeyRound, Loader2, RefreshCw, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckDetails } from "@/components/settings/credential-check";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NO_AUTOFILL } from "@/lib/utils";
import {
  addDockerEndpoint,
  checkDockerEndpoint,
  checkEndpointForSandboxes,
  deleteDockerEndpoint,
  getDockerEndpoints,
  getHostEndpointKey,
  type DockerEndpoint,
} from "@/services/docker-endpoints";
import { copyText } from "@/lib/clipboard";
import { useT } from "@/i18n/provider";

const QUERY_KEY = ["docker-endpoints"];

function formatMem(mb: number): string {
  return mb >= 1024 ? `${Math.round(mb / 1024)} GB` : `${mb} MB`;
}

/**
 * Other machines' Docker daemons that local sandboxes can run on (spec 26).
 * Adding one probes it first, so a row here is a daemon that answered.
 */
export function DockerEndpointsSection() {
  const qc = useQueryClient();
  const t = useT("settings");
  const tc = useT("common");
  const [name, setName] = useState("");
  const [host, setHost] = useState("");

  const endpoints = useQuery({ queryKey: QUERY_KEY, queryFn: getDockerEndpoints });
  // On a Nexus host (spec 27 phase 6): it has no Docker of its own, and reaches
  // endpoints with a key of its own that the target has to authorize.
  const hostKey = useQuery({ queryKey: ["host-endpoint-key"], queryFn: getHostEndpointKey });
  const isHost = hostKey.data?.isHost ?? false;
  const invalidate = () => qc.invalidateQueries({ queryKey: QUERY_KEY });

  const add = useMutation({
    mutationFn: addDockerEndpoint,
    onSuccess: () => {
      setName("");
      setHost("");
      invalidate();
    },
  });
  const check = useMutation({ mutationFn: checkDockerEndpoint, onSettled: invalidate });
  const remove = useMutation({ mutationFn: deleteDockerEndpoint, onSettled: invalidate });

  const list = endpoints.data ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Container className="h-5 w-5" />
          {t("dockerEndpointsTitle")}
        </CardTitle>
        <CardDescription>
          {t.rich("dockerEndpointsDescription", undefined, { code: (c) => <code>{c}</code> })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {endpoints.isLoading ? (
          <div className="text-sm text-muted-foreground">{t("dockerEndpointsLoading")}</div>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {isHost
              ? t("dockerEndpointsEmptyHost")
              : t("dockerEndpointsEmpty")}
          </p>
        ) : (
          <div className="space-y-2">
            {list.map((ep) => (
              <EndpointRow
                key={ep.id}
                endpoint={ep}
                checking={check.isPending && check.variables === ep.id}
                removing={remove.isPending && remove.variables === ep.id}
                onCheck={() => check.mutate(ep.id)}
                onRemove={() => remove.mutate(ep.id)}
              />
            ))}
          </div>
        )}
        {remove.isError && (
          <p className="text-xs text-destructive">{(remove.error as Error).message}</p>
        )}

        {isHost && hostKey.data?.publicKey && <HostKeyCard publicKey={hostKey.data.publicKey} />}

        <form
          className="space-y-2 rounded-md border border-border/50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate({ name: name.trim(), host: host.trim() });
          }}
        >
          <Label className="text-xs font-medium">{t("dockerEndpointsAddTitle")}</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              {...NO_AUTOFILL}
              placeholder={t("dockerEndpointsNamePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="sm:w-40"
              aria-label={tc("name")}
            />
            <Input
              {...NO_AUTOFILL}
              placeholder={isHost ? "ssh://user@192.168.1.35" : t("dockerEndpointsHostPlaceholder")}
              value={host}
              onChange={(e) => setHost(e.target.value)}
              className="font-mono text-xs"
              aria-label={t("dockerEndpointsHostAria")}
            />
            <Button type="submit" disabled={add.isPending || !name.trim() || !host.trim()}>
              {add.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {t("dockerEndpointsProbing")}
                </>
              ) : (
                tc("add")
              )}
            </Button>
          </div>
          {add.isError && (
            <pre className="whitespace-pre-wrap text-xs text-destructive">
              {(add.error as Error).message}
            </pre>
          )}
          {isHost ? (
            <p className="text-[11px] text-muted-foreground">
              {t.rich("dockerEndpointsHostHint", undefined, {
                b: (c) => <strong>{c}</strong>,
                code: (c) => <code>{c}</code>,
              })}
            </p>
          ) : (
            <div className="space-y-1 text-[11px] text-muted-foreground">
              <p>
                {t.rich("dockerEndpointsHintSsh", undefined, { code: (c) => <code>{c}</code> })}
              </p>
              <p>
                {t.rich("dockerEndpointsHintUnix", undefined, { code: (c) => <code>{c}</code> })}
              </p>
              <p>
                {t.rich("dockerEndpointsHintTcp", undefined, { code: (c) => <code>{c}</code> })}
              </p>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function EndpointRow({
  endpoint: ep,
  checking,
  removing,
  onCheck,
  onRemove,
}: {
  endpoint: DockerEndpoint;
  checking: boolean;
  removing: boolean;
  onCheck: () => void;
  onRemove: () => void;
}) {
  const healthy = !ep.lastError;
  const qc = useQueryClient();
  const t = useT("settings");
  const [showCheck, setShowCheck] = useState(false);
  const sandboxTest = useMutation({
    mutationFn: () => checkEndpointForSandboxes(ep.id),
    onSettled: () => {
      setShowCheck(true);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const check = sandboxTest.data ?? ep.sandboxCheck ?? null;
  const readiness = (status: "ok" | "warn" | "fail") =>
    ({
      ok: t("dockerEndpointsReadinessOk"),
      warn: t("dockerEndpointsReadinessWarn"),
      fail: t("dockerEndpointsReadinessFail"),
    })[status];
  const dot = check ? { ok: "bg-emerald-400", warn: "bg-amber-400", fail: "bg-destructive" }[check.status] : null;
  return (
    <div className="rounded-md border border-border/50 bg-muted/20 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${healthy ? "bg-emerald-400" : "bg-destructive"}`}
          title={healthy ? t("dockerEndpointsAnswered") : t("dockerEndpointsCheckFailed")}
        />
        <span className="text-sm font-medium">{ep.name}</span>
        <code className="text-[11px] text-muted-foreground">{ep.host}</code>
        {ep.kind && (
          <Badge
            variant={ep.kind === "remote" ? "secondary" : "outline"}
            className="text-[10px]"
            title={
              ep.kind === "remote"
                ? t("dockerEndpointsRemoteTitle")
                : t("dockerEndpointsLocalTitle")
            }
          >
            {ep.kind === "remote" ? t("dockerEndpointsRemote") : t("dockerEndpointsLocal")}
          </Badge>
        )}
        {ep.serverVersion && (
          <Badge variant="secondary" className="text-[10px]">
            Docker {ep.serverVersion}
          </Badge>
        )}
        {ep.arch && (
          <Badge variant="secondary" className="text-[10px]">
            {ep.arch}
          </Badge>
        )}
        {ep.memTotalMb != null && (
          <Badge variant="secondary" className="text-[10px]">
            {formatMem(ep.memTotalMb)} RAM
          </Badge>
        )}
        {ep.sandboxCount > 0 && (
          <Badge variant="outline" className="text-[10px]">
            {t("dockerEndpointsSandboxes", { count: ep.sandboxCount })}
          </Badge>
        )}
        {ep.hostCount > 0 && (
          <Badge variant="outline" className="text-[10px]">
            {t("dockerEndpointsHosts", { count: ep.hostCount })}
          </Badge>
        )}
        {ep.botCount > 0 && (
          <Badge variant="outline" className="text-[10px]">
            {t("dockerEndpointsBotComputers", { count: ep.botCount })}
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-1">
          {ep.lastCheckedAt && (
            <span className="text-[10px] text-muted-foreground">
              {t("dockerEndpointsChecked", {
                when: formatDistanceToNow(new Date(ep.lastCheckedAt), {
                  addSuffix: true,
                  locale: t.locale === "es" ? es : undefined,
                }),
              })}
            </span>
          )}
          {dot && (
            <button
              type="button"
              onClick={() => setShowCheck((v) => !v)}
              title={t("dockerEndpointsReadiness", { status: readiness(check!.status) })}
              className="flex items-center"
            >
              <span className={`h-2 w-2 rounded-full ${dot}`} />
            </button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs"
            onClick={() => sandboxTest.mutate()}
            disabled={sandboxTest.isPending}
            title={t("dockerEndpointsTestTitle")}
          >
            {sandboxTest.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <FlaskConical className="h-3 w-3" />}
            {sandboxTest.isPending ? t("dockerEndpointsTesting") : t("dockerEndpointsTest")}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            title={t("dockerEndpointsCheckAgain")}
            onClick={onCheck}
            disabled={checking}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            title={
              ep.sandboxCount + ep.hostCount + ep.botCount > 0
                ? t("dockerEndpointsDestroyFirst")
                : t("dockerEndpointsRemove")
            }
            onClick={onRemove}
            disabled={removing || ep.sandboxCount + ep.hostCount + ep.botCount > 0}
          >
            <Trash2 className="h-3.5 w-3.5 text-destructive" />
          </Button>
        </div>
      </div>
      {ep.lastError && (
        <pre className="mt-1.5 whitespace-pre-wrap text-[11px] text-destructive">
          {ep.lastError}
        </pre>
      )}
      {showCheck && (check || sandboxTest.isError) && (
        <CheckDetails
          result={check}
          error={sandboxTest.isError ? (sandboxTest.error as Error).message : null}
        />
      )}
    </div>
  );
}

/**
 * The key a Nexus host reaches endpoints with, and the one line that
 * authorizes it on a target. The private half stays in the host's data volume.
 */
function HostKeyCard({ publicKey }: { publicKey: string }) {
  const t = useT("settings");
  const tc = useT("common");
  const [copied, setCopied] = useState<"key" | "cmd" | null>(null);
  const command = `echo '${publicKey}' >> ~/.ssh/authorized_keys`;
  const copy = async (what: "key" | "cmd") => {
    await copyText(what === "key" ? publicKey : command);
    setCopied(what);
    setTimeout(() => setCopied(null), 1500);
  };
  return (
    <div className="space-y-2 rounded-md border border-border/50 p-3">
      <Label className="flex items-center gap-1.5 text-xs font-medium">
        <KeyRound className="h-3.5 w-3.5" /> {t("dockerEndpointsHostKeyTitle")}
      </Label>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-[11px]" title={publicKey}>
          {publicKey}
        </code>
        <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => void copy("key")}>
          {copied === "key" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {tc("copy")}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {t("dockerEndpointsHostKeyRunOnce")}
      </p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-[11px]" title={command}>
          {command}
        </code>
        <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => void copy("cmd")}>
          {copied === "cmd" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {tc("copy")}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {t.rich("dockerEndpointsHostKeyGroup", undefined, { code: (c) => <code>{c}</code> })}
      </p>
    </div>
  );
}
