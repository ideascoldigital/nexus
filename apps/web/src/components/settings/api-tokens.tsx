"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, KeyRound, Loader2, Plus, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Key, Translator } from "@/i18n/translate";
import { API_SCOPES, type ApiScope } from "@/lib/api-scopes";

/**
 * Bearer tokens for the MCP control surface (spec 21) — how a local Claude, or
 * any other system, reaches this Nexus. The card exists mostly to make the
 * blast radius of each token visible: what it can do, when it was last used,
 * and a one-click revoke for the day one leaks.
 */

type ApiTokenSummary = {
  id: string;
  name: string;
  scopes: ApiScope[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

/**
 * What creation returns, and the only time the token exists outside the
 * client's own config. The ready-made command rides along so connecting is a
 * paste rather than three fields assembled by hand.
 */
type IssuedToken = ApiTokenSummary & {
  token: string;
  mcpUrl: string;
  command: string;
};

/** What each scope lets a holder do, in the terms of the thing it affects. */
const SCOPE_COPY: Record<ApiScope, { label: Key<"settings">; detail: Key<"settings"> }> = {
  "projects:read": { label: "apiTokensScopeProjectsRead", detail: "apiTokensScopeProjectsReadDetail" },
  "projects:write": { label: "apiTokensScopeProjectsWrite", detail: "apiTokensScopeProjectsWriteDetail" },
  "files:read": { label: "apiTokensScopeFilesRead", detail: "apiTokensScopeFilesReadDetail" },
  "files:write": { label: "apiTokensScopeFilesWrite", detail: "apiTokensScopeFilesWriteDetail" },
  "tasks:read": { label: "apiTokensScopeTasksRead", detail: "apiTokensScopeTasksReadDetail" },
  "tasks:write": { label: "apiTokensScopeTasksWrite", detail: "apiTokensScopeTasksWriteDetail" },
  "sandboxes:read": { label: "apiTokensScopeSandboxesRead", detail: "apiTokensScopeSandboxesReadDetail" },
  "sandboxes:write": { label: "apiTokensScopeSandboxesWrite", detail: "apiTokensScopeSandboxesWriteDetail" },
  "drive:read": { label: "apiTokensScopeDriveRead", detail: "apiTokensScopeDriveReadDetail" },
  "drive:write": { label: "apiTokensScopeDriveWrite", detail: "apiTokensScopeDriveWriteDetail" },
  "gmail:read": { label: "apiTokensScopeGmailRead", detail: "apiTokensScopeGmailReadDetail" },
  "gmail:write": { label: "apiTokensScopeGmailWrite", detail: "apiTokensScopeGmailWriteDetail" },
  "calendar:read": { label: "apiTokensScopeCalendarRead", detail: "apiTokensScopeCalendarReadDetail" },
  "calendar:write": { label: "apiTokensScopeCalendarWrite", detail: "apiTokensScopeCalendarWriteDetail" },
  "sheets:read": { label: "apiTokensScopeSheetsRead", detail: "apiTokensScopeSheetsReadDetail" },
  "sheets:write": { label: "apiTokensScopeSheetsWrite", detail: "apiTokensScopeSheetsWriteDetail" },
  "calls:write": { label: "apiTokensScopeCallsWrite", detail: "apiTokensScopeCallsWriteDetail" },
  "teams:write": { label: "apiTokensScopeTeamsWrite", detail: "apiTokensScopeTeamsWriteDetail" },
};

/** The one scope worth a second look before handing the token to something. */
const COSTS_MONEY: ApiScope = "sandboxes:write";

function formatWhen(t: Translator<"settings">, value: string | null): string {
  if (!value) return t("apiTokensNever");
  return new Date(value).toLocaleString(t.locale);
}

export function ApiTokensSection() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const t = useT("settings");
  const tc = useT("common");

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ApiScope[]>(["tasks:read"]);
  const [issued, setIssued] = useState<IssuedToken | null>(null);
  const [copied, setCopied] = useState<"command" | "token" | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiTokenSummary | null>(null);

  const { data: tokens = [], isLoading } = useQuery<ApiTokenSummary[]>({
    queryKey: ["api-tokens"],
    queryFn: async () => {
      const res = await fetch("/api/api-tokens");
      if (!res.ok) throw new Error("Could not load tokens");
      return res.json();
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/api-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, scopes }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? t("apiTokensCreateFailed"));
      return body as IssuedToken;
    },
    onSuccess: (body) => {
      queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
      setCreating(false);
      setName("");
      setScopes(["tasks:read"]);
      // The only moment this value exists outside the client's config.
      setIssued(body);
    },
    onError: (err: Error) => {
      toast({ title: t("apiTokensCreateFailed"), description: err.message });
    },
  });

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/api-tokens/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(t("apiTokensRevokeFailed"));
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
      toast({ title: t("apiTokensRevoked") });
    },
    onError: (err: Error) => {
      toast({ title: t("apiTokensRevokeFailed"), description: err.message });
    },
  });

  const toggleScope = (scope: ApiScope) => {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const copy = async (what: "command" | "token") => {
    if (!issued) return;
    await navigator.clipboard.writeText(
      what === "command" ? issued.command : issued.token,
    );
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-5 w-5" />
          {t("apiTokensTitle")}
        </CardTitle>
        <CardDescription>{t("apiTokensDescription")}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4 mr-1.5" />
            {t("apiTokensNew")}
          </Button>
        </div>

        {isLoading ? (
          <p className="text-sm text-muted-foreground">{tc("loading")}</p>
        ) : tokens.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("apiTokensEmpty")}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {tokens.map((token) => (
              <li
                key={token.id}
                className="flex items-start justify-between gap-4 p-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium truncate">{token.name}</span>
                    {token.revokedAt && (
                      <Badge variant="outline">{t("apiTokensRevokedBadge")}</Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {token.scopes.map((scope) => (
                      <Badge
                        key={scope}
                        variant={
                          scope === COSTS_MONEY ? "destructive" : "secondary"
                        }
                        className="text-xs font-normal"
                      >
                        {scope}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("apiTokensUsage", {
                      lastUsed: formatWhen(t, token.lastUsedAt),
                      created: formatWhen(t, token.createdAt),
                    })}
                  </p>
                </div>

                {!token.revokedAt && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setRevokeTarget(token)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      {/* Create */}
      <Dialog open={creating} onOpenChange={setCreating}>
        {/* The scope list outgrows a laptop screen: it scrolls between a
            header and footer that stay in view. */}
        <DialogContent className="max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("apiTokensNewTitle")}</DialogTitle>
            <DialogDescription>{t("apiTokensNewDescription")}</DialogDescription>
          </DialogHeader>

          <div className="-mx-4 min-h-0 space-y-4 overflow-y-auto px-4">
            <div className="space-y-2">
              <Label htmlFor="token-name">{tc("name")}</Label>
              <Input
                id="token-name"
                value={name}
                placeholder={t("apiTokensNamePlaceholder")}
                onChange={(e) => setName(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t("apiTokensNameHint")}</p>
            </div>

            <div className="space-y-2">
              <Label>{t("apiTokensScopes")}</Label>
              <div className="space-y-2">
                {API_SCOPES.map((scope) => (
                  <label
                    key={scope}
                    className="flex items-start gap-2 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={scopes.includes(scope)}
                      onChange={() => toggleScope(scope)}
                      className="mt-1 h-3.5 w-3.5 accent-primary"
                    />
                    <span className="space-y-0.5">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        {t(SCOPE_COPY[scope].label)}
                        <code className="text-xs text-muted-foreground font-normal">
                          {scope}
                        </code>
                      </span>
                      <span
                        className={`block text-xs ${
                          scope === COSTS_MONEY
                            ? "text-destructive"
                            : "text-muted-foreground"
                        }`}
                      >
                        {t(SCOPE_COPY[scope].detail)}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)}>
              {tc("cancel")}
            </Button>
            <Button
              onClick={() => create.mutate()}
              disabled={!name.trim() || scopes.length === 0 || create.isPending}
            >
              {create.isPending && (
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
              )}
              {t("apiTokensCreate")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shown once */}
      <Dialog
        open={issued !== null}
        onOpenChange={(open) => {
          if (!open) setIssued(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("apiTokensConnectTitle")}</DialogTitle>
            <DialogDescription>{t("apiTokensConnectDescription")}</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label>{t("apiTokensRunThis")}</Label>
              <code className="block rounded-md border bg-muted p-3 text-xs font-mono break-all">
                {issued?.command}
              </code>
              <p className="text-xs text-muted-foreground">
                {t.rich("apiTokensPointingAt", { url: issued?.mcpUrl ?? "" }, {
                  code: (c) => <code>{c}</code>,
                })}
              </p>
              <Button size="sm" onClick={() => copy("command")}>
                {copied === "command" ? (
                  <Check className="h-4 w-4 mr-1.5" />
                ) : (
                  <Copy className="h-4 w-4 mr-1.5" />
                )}
                {t("apiTokensCopyCommand")}
              </Button>
            </div>

            <div className="space-y-2 border-t pt-3">
              <Label className="text-xs text-muted-foreground">
                {t("apiTokensBareToken")}
              </Label>
              <code className="block rounded-md border bg-muted p-3 text-xs font-mono break-all">
                {issued?.token}
              </code>
              <Button variant="outline" size="sm" onClick={() => copy("token")}>
                {copied === "token" ? (
                  <Check className="h-4 w-4 mr-1.5" />
                ) : (
                  <Copy className="h-4 w-4 mr-1.5" />
                )}
                {t("apiTokensCopyToken")}
              </Button>
            </div>
          </div>

          <DialogFooter>
            <Button onClick={() => setIssued(null)}>{tc("done")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke */}
      <AlertDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("apiTokensRevokeTitle", { name: revokeTarget?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("apiTokensRevokeDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (revokeTarget) revoke.mutate(revokeTarget.id);
                setRevokeTarget(null);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("apiTokensRevokeAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
