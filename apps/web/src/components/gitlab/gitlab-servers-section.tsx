"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { BrandIcon } from "@/components/ui/brand-icon";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  AlertCircle,
  CheckCircle,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import { type GitLabAccount, instanceHost } from "./gitlab-shared";

interface SavedCredential {
  id: string;
  name: string;
  provider: string;
  hint: string;
}

const DEFAULT_BASE_URL = "https://gitlab.com";

function AddServerDialog({ onSuccess }: { onSuccess: () => void }) {
  const [open, setOpen] = useState(false);
  const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE_URL);
  const [label, setLabel] = useState("");
  // "" means "paste a token instead" — the fallback for anyone who has not
  // saved a GitLab credential yet.
  const [credentialId, setCredentialId] = useState("");
  const [pat, setPat] = useState("");
  const { toast } = useToast();
  const t = useT("integrations");
  const tc = useT("common");

  const { data: credentials = [] } = useQuery<SavedCredential[]>({
    queryKey: ["cloud-credentials"],
    queryFn: async () => {
      const res = await fetch("/api/credentials");
      if (!res.ok) throw new Error("Failed to load credentials");
      return res.json();
    },
    enabled: open,
    select: (all) => all.filter((c) => c.provider === "gitlab"),
  });

  const usingPat = credentialId === "";

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/gitlab/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl,
          label,
          ...(usingPat ? { pat } : { credentialId }),
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(
          typeof err.error === "string" ? err.error : t("glServerAddFailed"),
        );
      }
      // 201 created a server, 200 re-registered one that was already there.
      return { account: await res.json(), created: res.status === 201 };
    },
    onSuccess: ({ account, created }) => {
      toast({
        title: created
          ? t("glServerConnectedToast")
          : t("glServerUpdatedToast", { label: account.label }),
        description: created
          ? undefined
          : t("glServerUpdatedBody"),
      });
      setOpen(false);
      setBaseUrl(DEFAULT_BASE_URL);
      setLabel("");
      setCredentialId("");
      setPat("");
      onSuccess();
    },
    onError: (err: Error) => {
      toast({
        title: t("glServerConnectFailed"),
        description: err.message,
        variant: "destructive",
      });
    },
  });

  // The token-creation deep link has to point at *this* instance, not
  // gitlab.com — a self-hosted user sent to gitlab.com mints a token that will
  // never authenticate against their server.
  const tokenUrl = (() => {
    try {
      return `${new URL(baseUrl.trim() || DEFAULT_BASE_URL).origin}/-/user_settings/personal_access_tokens?name=Nexus%20issues&scopes=read_api`;
    } catch {
      return null;
    }
  })();

  const filled =
    baseUrl.trim() && label.trim() && (usingPat ? pat.trim() : credentialId);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger nativeButton render={<Button size="sm" />}>
        <Plus className="h-4 w-4 mr-1.5" />
        {t("glServerAdd")}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BrandIcon brand="gitlab" className="h-5 w-5" />
            {t("glServerConnectTitle")}
          </DialogTitle>
          <DialogDescription>
            {t.rich("glServerConnectHelp", undefined, {
              code: (c) => <code className="text-xs bg-muted px-1 py-0.5 rounded">{c}</code>,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="gitlab-url">{t("glServerInstanceUrl")}</Label>
            <Input
              id="gitlab-url"
              placeholder="https://gitlab.example.com"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="font-mono text-xs"
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              {t.rich("glServerInstanceUrlHint", undefined, {
                code: (c) => <code className="text-[10px]">{c}</code>,
              })}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="gitlab-label">{t("accountLabel")}</Label>
            <Input
              id="gitlab-label"
              placeholder={t("glServerLabelPlaceholder")}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="gitlab-credential">{t("glServerToken")}</Label>
            <Select
              value={credentialId}
              onValueChange={(v) => setCredentialId(v ?? "")}
            >
              <SelectTrigger id="gitlab-credential">
                <SelectValue placeholder={t("glServerPasteToken")}>
                  {(v: unknown) =>
                    credentials.find((c) => c.id === v)?.name ??
                    t("glServerPasteToken")
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">{t("glServerPasteToken")}</SelectItem>
                {credentials.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                    <span className="text-muted-foreground ml-1">{c.hint}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {credentials.length === 0 && (
              <p className="text-xs text-muted-foreground">
                {t("glServerNoCredentials")}
              </p>
            )}
          </div>

          {usingPat && (
            <div className="space-y-2">
              <Label htmlFor="gitlab-pat">Personal Access Token</Label>
              <Input
                id="gitlab-pat"
                type="password"
                placeholder="glpat-xxxxxxxxxxxxxxxxxxxx"
                value={pat}
                onChange={(e) => setPat(e.target.value)}
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">
                {t("glServerTokenStoredLocally")}
                {tokenUrl && (
                  <>
                    {" "}
                    <a
                      href={tokenUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      {t("glServerCreateToken")}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </>
                )}
              </p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {tc("cancel")}
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={!filled || mutation.isPending}
          >
            {mutation.isPending && (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            )}
            {t("accountConnect")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ServerRow({ account }: { account: GitLabAccount }) {
  const { toast } = useToast();
  const t = useT("integrations");
  const tc = useT("common");
  const queryClient = useQueryClient();

  const refreshMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/gitlab/accounts/${account.id}`, {
        method: "PATCH",
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || t("accountValidationFailed"));
      }
      return res.json();
    },
    onSuccess: () => {
      toast({ title: t("glServerRevalidatedToast") });
      queryClient.invalidateQueries({ queryKey: ["gitlab-accounts"] });
    },
    onError: (err: Error) => {
      toast({
        title: tc("error"),
        description: err.message,
        variant: "destructive",
      });
      queryClient.invalidateQueries({ queryKey: ["gitlab-accounts"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/gitlab/accounts/${account.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(t("glServerRemoveFailed"));
    },
    onSuccess: () => {
      toast({ title: t("glServerRemovedToast") });
      queryClient.invalidateQueries({ queryKey: ["gitlab-accounts"] });
    },
    onError: (err: Error) => {
      toast({
        title: tc("error"),
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const meta = account.metadata;
  const isConnected = account.status === "connected";

  return (
    <div className="flex items-center gap-4 py-3">
      <Avatar className="h-9 w-9">
        <AvatarImage src={meta?.avatar_url ?? undefined} alt={meta?.username} />
        <AvatarFallback>
          <BrandIcon brand="gitlab" className="h-4 w-4" />
        </AvatarFallback>
      </Avatar>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-sm">{account.label}</span>
          {meta?.web_url && meta.username && (
            <a
              href={meta.web_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
            >
              @{meta.username}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          <Badge
            variant={isConnected ? "secondary" : "destructive"}
            className="text-xs"
          >
            {isConnected ? (
              <CheckCircle className="h-3 w-3 mr-1" />
            ) : (
              <AlertCircle className="h-3 w-3 mr-1" />
            )}
            {account.status === "connected"
              ? t("accountStatusConnected")
              : account.status === "error"
                ? t("accountStatusError")
                : account.status}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground truncate">
          {instanceHost(account)}
          {" · "}
          {meta?.credentialId ? t("glServerSavedCredential") : t("glServerPastedToken")}
        </p>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => refreshMutation.mutate()}
          disabled={refreshMutation.isPending}
          title={t("accountRevalidate")}
        >
          {refreshMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
        </Button>

        <AlertDialog>
          <AlertDialogTrigger
            nativeButton
            render={
              <Button
                variant="ghost"
                size="sm"
                disabled={deleteMutation.isPending}
              />
            }
          >
            <Trash2 className="h-4 w-4 text-destructive" />
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("glServerRemoveTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t.rich("glServerRemoveBody", { label: account.label }, {
                  b: (c) => <strong>{c}</strong>,
                })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{tc("cancel")}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => deleteMutation.mutate()}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {tc("remove")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}

/**
 * `bare`: inside Connect apps (spec 39) — no card or title of its own (the
 * page around it says what it is), just its actions and its rows.
 */
export function GitLabServersSection({ bare = false }: { bare?: boolean } = {}) {
  const queryClient = useQueryClient();
  const t = useT("integrations");

  const { data: accounts = [], isLoading } = useQuery<GitLabAccount[]>({
    queryKey: ["gitlab-accounts"],
    queryFn: async () => {
      const res = await fetch("/api/gitlab/accounts");
      if (!res.ok) throw new Error("Failed to load GitLab servers");
      return res.json();
    },
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["gitlab-accounts"] });

  return (
    <Card className={bare ? "gap-3 border-0 bg-transparent py-0 shadow-none ring-0" : undefined}>
      <CardHeader className={bare ? "px-0" : undefined}>
        <div className="flex items-center justify-between">
          <div className={bare ? "sr-only" : undefined}>
            <CardTitle className="flex items-center gap-2">
              <BrandIcon brand="gitlab" className="h-5 w-5" />
              {t("glServersTitle")}
            </CardTitle>
            <CardDescription className="mt-1">
              {t("glServersDescription")}
            </CardDescription>
          </div>
          <AddServerDialog onSuccess={refresh} />
        </div>
      </CardHeader>
      <CardContent className={bare ? "rounded-xl border border-border bg-card/60 px-3" : undefined}>
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("glServersLoading")}
          </div>
        ) : accounts.length === 0 ? (
          <div className="py-8 text-center">
            <BrandIcon
              brand="gitlab"
              className="h-10 w-10 mx-auto text-muted-foreground/40 mb-3"
            />
            <p className="text-sm text-muted-foreground">
              {t("glServersEmpty")}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {t("glServersEmptyHint")}
            </p>
          </div>
        ) : (
          <div className="divide-y">
            {accounts.map((account) => (
              <ServerRow key={account.id} account={account} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
