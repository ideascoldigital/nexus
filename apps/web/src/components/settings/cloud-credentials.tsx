"use client";

import { useState, type ReactNode } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import {
  Bot,
  Cloud,
  GitBranch,
  KeyRound,
  Loader2,
  Network,
  Server,
  Trash2,
} from "lucide-react";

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
import { NO_AUTOFILL } from "@/lib/utils";
import { useT } from "@/i18n/provider";
import type { Key } from "@/i18n/translate";
import { useCredentialCheck } from "@/components/settings/credential-check";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createCredential,
  deleteCredential,
  getCredentials,
  type CloudCredentialSummary,
  type CredentialProvider,
  type GitProvider,
  type LlmProvider,
  type NewCredentialInput,
  type SandboxProvider,
} from "@/services/sandbox";
import { tokenCreateUrl } from "@/lib/git-credentials";

/** Everything a saved credential can be for. */
export const CREDENTIAL_PROVIDERS: {
  value: CredentialProvider;
  label: string;
}[] = [
  { value: "civo", label: "Civo" },
  { value: "aws", label: "AWS EC2" },
  { value: "github", label: "GitHub" },
  { value: "gitlab", label: "GitLab" },
  { value: "bitbucket", label: "Bitbucket" },
  { value: "claude", label: "Claude Code" },
  // Nexus hosts (spec 19) and sandboxes. Stored as
  // { authKey?, loginServer? } — `resolveTailscaleKey` also accepts the
  // legacy `token` field rows saved before the control-server option existed.
  { value: "tailscale", label: "Tailscale" },
  { value: "openai", label: "OpenAI" },
  { value: "openrouter", label: "OpenRouter" },
  { value: "google", label: "Google (Gemini)" },
  { value: "xai-llm", label: "xAI (Grok)" },
  { value: "anthropic-key", label: "Anthropic API key" },
  { value: "zai", label: "Z.ai (GLM)" },
];

/** LLM provider API keys — consumed by the OpenCode brain on sandboxes. */
export const LLM_UI_PROVIDERS = CREDENTIAL_PROVIDERS.filter((p) =>
  [
    "openai",
    "openrouter",
    "google",
    "xai-llm",
    "anthropic-key",
    "zai",
  ].includes(p.value),
);

const LLM_PROVIDER_VALUES = new Set(LLM_UI_PROVIDERS.map((p) => p.value));

/** Compute providers only — what a sandbox instance runs on. */
export const SANDBOX_PROVIDERS = CREDENTIAL_PROVIDERS.filter(
  (p): p is { value: SandboxProvider; label: string } =>
    p.value === "civo" || p.value === "aws",
);

/** Git hosting providers — tokens for cloning and PRs. */
export const GIT_CREDENTIAL_PROVIDERS = CREDENTIAL_PROVIDERS.filter(
  (p) => p.value === "github" || p.value === "gitlab" || p.value === "bitbucket",
);

const GIT_PROVIDER_VALUES = new Set(
  GIT_CREDENTIAL_PROVIDERS.map((p) => p.value),
);

/**
 * Container registry each git host runs, which the same token logs in to. Shown
 * as the placeholder so the override field says what it is overriding;
 * Bitbucket has no registry of its own, so there is nothing to prefill.
 */
export const DEFAULT_REGISTRY_HOST: Record<string, string> = {
  github: "ghcr.io",
  gitlab: "registry.gitlab.com",
};

/** Claude Code OAuth tokens — one per account/seat, selectable per project. */
export const CLAUDE_CREDENTIAL_PROVIDERS = CREDENTIAL_PROVIDERS.filter(
  (p) => p.value === "claude",
);

/** Tailscale auth keys — used to join a Nexus host to the tailnet (spec 19). */
export const TAILSCALE_CREDENTIAL_PROVIDERS = CREDENTIAL_PROVIDERS.filter(
  (p) => p.value === "tailscale",
);

export function sandboxProviderLabel(provider: CredentialProvider): string {
  return (
    CREDENTIAL_PROVIDERS.find((p) => p.value === provider)?.label ?? provider
  );
}

/**
 * Every place that creates or deletes a credential must refresh BOTH consumers:
 * the Settings lists ("cloud-credentials") and every project's sandbox drawer
 * ("project-setup" prefix matches all projects). Use this everywhere so the
 * Settings page and the sandboxes UI never disagree.
 */
export function invalidateCredentialQueries(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ["cloud-credentials"] });
  qc.invalidateQueries({ queryKey: ["project-setup"] });
}

const TOKEN_PLACEHOLDER: Record<string, Key<"settings">> = {
  civo: "cloudCredsTokenCivo",
  github: "cloudCredsTokenGithub",
  gitlab: "cloudCredsTokenGitlab",
  bitbucket: "cloudCredsTokenBitbucket",
  claude: "cloudCredsTokenClaude",
  tailscale: "cloudCredsTokenTailscale",
  openai: "cloudCredsTokenOpenai",
  openrouter: "cloudCredsTokenOpenrouter",
  google: "cloudCredsTokenGoogle",
  "xai-llm": "cloudCredsTokenXai",
  "anthropic-key": "cloudCredsTokenAnthropic",
  zai: "cloudCredsTokenZai",
};

const NAME_EXAMPLE: Record<string, Key<"settings">> = {
  civo: "cloudCredsExampleCivo",
  aws: "cloudCredsExampleAws",
  github: "cloudCredsExampleGithub",
  gitlab: "cloudCredsExampleGitlab",
  bitbucket: "cloudCredsExampleBitbucket",
  claude: "cloudCredsExampleClaude",
  tailscale: "cloudCredsExampleTailscale",
  openai: "cloudCredsExampleOpenai",
  openrouter: "cloudCredsExampleOpenrouter",
  google: "cloudCredsExampleGoogle",
  "xai-llm": "cloudCredsExampleXai",
  "anthropic-key": "cloudCredsExampleAnthropic",
  zai: "cloudCredsExampleZai",
};

// Providers whose token comes from a local CLI command instead of a web page.
const TOKEN_CREATE_COMMAND: Record<string, string> = {
  claude: "claude setup-token",
};

// Deep links to each provider's token-creation page. GitHub and GitLab
// support pre-filling name/scopes via the URL, so the token comes out with
// the permissions sandboxes need (clone, push, PRs) without hunting for them.
const TOKEN_CREATE_URL: Record<string, string> = {
  // `read:packages` is what lets a Nexus host pull a private image from ghcr.io.
  // Worth pre-selecting even though most tokens are only used for cloning:
  // without it GHCR still *issues* a token, so `docker login` succeeds and the
  // pull is denied — a failure that only surfaces minutes into a bootstrap, on
  // an instance that is already billing. `project` covers reading and updating
  // GitHub Projects boards.
  github:
    "https://github.com/settings/tokens/new?scopes=repo,workflow,read:packages,project&description=Nexus%20sandboxes",
  gitlab:
    "https://gitlab.com/-/user_settings/personal_access_tokens?name=Nexus%20sandboxes&scopes=api,read_repository,write_repository,read_registry",
  bitbucket: "https://bitbucket.org/account/settings/app-passwords/new",
  civo: "https://dashboard.civo.com/security",
  aws: "https://console.aws.amazon.com/iam/home#/security_credentials",
  // The three toggles the bootstrap depends on: reusable (a one-shot key
  // breaks the second host), pre-authorized (otherwise the machine waits for
  // manual approval and reads as "provisioned but unreachable"), and ephemeral
  // (a destroyed host should not linger in the tailnet).
  tailscale: "https://login.tailscale.com/admin/settings/keys",
  openai: "https://platform.openai.com/api-keys",
  openrouter: "https://openrouter.ai/keys",
  google: "https://aistudio.google.com/apikey",
  "xai-llm": "https://console.x.ai",
  "anthropic-key": "https://console.anthropic.com/settings/keys",
  zai: "https://z.ai/manage-apikey/apikey-list",
};

// Name + secrets for one provider; secrets go straight to /api/credentials
// and are never echoed back.
export function NewCredentialForm({
  provider,
  onSaved,
}: {
  provider: CredentialProvider;
  onSaved: (created: CloudCredentialSummary) => void;
}) {
  const t = useT("settings");
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [registryHost, setRegistryHost] = useState("");
  const [loginServer, setLoginServer] = useState("");
  const [apiToken, setApiToken] = useState("");
  const isGit = GIT_PROVIDER_VALUES.has(provider);
  const isTailscale = provider === "tailscale";
  // Sending a self-hosted user to github.com/gitlab.com mints a token that can
  // never authenticate against their own install, so the link follows whatever
  // instance the registry override implies.
  const tokenLink = tokenCreateUrl(
    TOKEN_CREATE_URL[provider] ?? "",
    isGit ? registryHost : null,
    DEFAULT_REGISTRY_HOST[provider],
  );

  const mutation = useMutation({
    mutationFn: () => {
      const input: NewCredentialInput =
        provider === "aws"
          ? {
              provider: "aws",
              name: name.trim(),
              accessKeyId: accessKeyId.trim(),
              secretAccessKey: secretAccessKey.trim(),
            }
          : LLM_PROVIDER_VALUES.has(provider)
            ? {
                provider: provider as LlmProvider,
                name: name.trim(),
                apiKey: token.trim(),
              }
            : isTailscale
              ? {
                  provider: "tailscale",
                  name: name.trim(),
                  // Either half may be omitted: a key alone is Tailscale's own
                  // control plane, a server alone is a browser login on a
                  // self-hosted one.
                  ...(token.trim() ? { authKey: token.trim() } : {}),
                  ...(apiToken.trim() && !loginServer.trim()
                    ? { apiToken: apiToken.trim() }
                    : {}),
                  ...(loginServer.trim()
                    ? { loginServer: loginServer.trim() }
                    : {}),
                }
              : {
                  provider: provider as "civo" | GitProvider | "claude",
                  name: name.trim(),
                  token: token.trim(),
                  ...(isGit && registryHost.trim()
                    ? { registryHost: registryHost.trim() }
                    : {}),
                };
      return createCredential(input);
    },
    onSuccess: (created) => {
      setName("");
      setToken("");
      setAccessKeyId("");
      setSecretAccessKey("");
      setRegistryHost("");
      setLoginServer("");
      setApiToken("");
      onSaved(created);
    },
  });

  const filled =
    name.trim() &&
    (provider === "aws"
      ? accessKeyId.trim() && secretAccessKey.trim()
      : // Tailscale needs one of the two, not both: no key is the normal case
        // on a control plane you do not administer.
        isTailscale
        ? token.trim() || loginServer.trim()
        : token.trim());

  return (
    <form
      className="space-y-1.5"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        if (filled) mutation.mutate();
      }}
    >
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={t("cloudCredsNamePlaceholder", {
          example: NAME_EXAMPLE[provider] ? t(NAME_EXAMPLE[provider]) : provider,
        })}
        className="text-xs"
        autoComplete="off"
        {...NO_AUTOFILL}
      />
      {provider === "aws" ? (
        <>
          <Input
            value={accessKeyId}
            onChange={(e) => setAccessKeyId(e.target.value)}
            placeholder={t("cloudCredsAwsKeyId")}
            className="font-mono text-xs"
            autoComplete="off"
            {...NO_AUTOFILL}
          />
          <Input
            type="password"
            value={secretAccessKey}
            onChange={(e) => setSecretAccessKey(e.target.value)}
            placeholder={t("cloudCredsAwsSecret")}
            className="font-mono text-xs"
            autoComplete="new-password"
            {...NO_AUTOFILL}
          />
        </>
      ) : (
        <Input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={t(TOKEN_PLACEHOLDER[provider] ?? "cloudCredsTokenDefault")}
          className="font-mono text-xs"
          autoComplete="new-password"
          {...NO_AUTOFILL}
        />
      )}
      {isTailscale && (
        <>
          <Input
            value={loginServer}
            onChange={(e) => setLoginServer(e.target.value)}
            placeholder={t("cloudCredsLoginServerPlaceholder")}
            className="font-mono text-xs"
            autoComplete="off"
            {...NO_AUTOFILL}
          />
          <p className="text-[10px] text-muted-foreground">
            {t.rich("cloudCredsLoginServerHelp", undefined, { code: (c) => <code>{c}</code> })}
          </p>
          {/* Tailscale's admin API only: a self-hosted server has its own. */}
          {!loginServer.trim() && (
            <>
              <Input
                type="password"
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                placeholder={t("cloudCredsTailscaleApiToken")}
                className="font-mono text-xs"
                autoComplete="new-password"
                {...NO_AUTOFILL}
              />
              <p className="text-[10px] text-muted-foreground">
                {t.rich("cloudCredsTailscaleApiTokenHelp", undefined, { code: (c) => <code>{c}</code> })}
              </p>
            </>
          )}
        </>
      )}
      {isGit && (
        <>
          <Input
            value={registryHost}
            onChange={(e) => setRegistryHost(e.target.value)}
            placeholder={
              DEFAULT_REGISTRY_HOST[provider]
                ? t("cloudCredsRegistryPlaceholderDefault", { host: DEFAULT_REGISTRY_HOST[provider] })
                : t("cloudCredsRegistryPlaceholder")
            }
            className="font-mono text-xs"
            autoComplete="off"
            {...NO_AUTOFILL}
          />
          <p className="text-[10px] text-muted-foreground">
            {t("cloudCredsRegistryHelp")}
          </p>
        </>
      )}
      {TOKEN_CREATE_COMMAND[provider] && (
        <p className="text-[10px] text-muted-foreground">
          {t.rich("cloudCredsRunCommand", { command: TOKEN_CREATE_COMMAND[provider] }, {
            code: (c) => <code>{c}</code>,
          })}
        </p>
      )}
      {/* The deep link points at login.tailscale.com, which is the wrong place
          to look once a self-hosted control server is named. */}
      {TOKEN_CREATE_URL[provider] && !(isTailscale && loginServer.trim()) && (
        <a
          href={tokenLink.url}
          target="_blank"
          rel="noreferrer"
          className="block text-[10px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          {/* Naming the host, not the provider, once the link has been pointed
              somewhere else: the registry override only *implies* the web host,
              so the guess has to be readable before it is clicked. */}
          {t(
            provider === "github" || provider === "gitlab"
              ? "cloudCredsCreateTokenPreselected"
              : "cloudCredsCreateToken",
            { host: tokenLink.overridden ? tokenLink.host : sandboxProviderLabel(provider) },
          )}{" "}
          ↗
        </a>
      )}
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={mutation.isPending || !filled}
      >
        {mutation.isPending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          t("cloudCredsSave")
        )}
      </Button>
      {mutation.isError && (
        <p className="text-xs text-destructive">
          {(mutation.error as Error).message}
        </p>
      )}
    </form>
  );
}

// Shared Settings-page card: saved credentials for a subset of providers,
// plus creation. The same credentials are offered in each project's sandbox
// settings drawer.
/**
 * One saved credential: its name and non-secret details, the Test controls
 * where the provider has a check (spec 28), and delete. The test result
 * expands below the line.
 */
function CredentialRow({
  cred,
  onDelete,
  deleting,
  justSaved = false,
}: {
  cred: CloudCredentialSummary;
  onDelete: () => void;
  deleting: boolean;
  justSaved?: boolean;
}) {
  const check = useCredentialCheck(cred, justSaved);
  const t = useT("settings");
  return (
    <div className="rounded-xl border border-border bg-card/60 px-3 py-2">
      <div className="flex items-center gap-3">
        <span className="text-sm font-medium">{cred.name}</span>
        <Badge variant="secondary" className="text-[10px]">
          {sandboxProviderLabel(cred.provider)}
        </Badge>
        {cred.hint && (
          <code
            className="text-[10px] text-muted-foreground"
            title={t("cloudCredsTokenMasked")}
          >
            {cred.hint}
          </code>
        )}
        {/* Labelled, because an unadorned host sitting next to the
            masked token reads as more of the same secret. For a
            self-hosted install this is the one field that says which
            instance the credential belongs to. */}
        {cred.registryHost && (
          <span
            className="flex items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground"
            title={t("cloudCredsRegistryHostTitle")}
          >
            <Server className="h-3 w-3" />
            <code>{cred.registryHost}</code>
          </span>
        )}
        {/* Same reasoning as above: without it, two Tailscale
            credentials differing only in control plane look identical. */}
        {cred.loginServer && (
          <span
            className="flex items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground"
            title={t("cloudCredsLoginServerTitle")}
          >
            <Network className="h-3 w-3" />
            <code>{cred.loginServer}</code>
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {check.controls}
          <Button
            size="icon-sm"
            variant="ghost"
            title={t("cloudCredsDelete")}
            onClick={onDelete}
            disabled={deleting}
          >
            <Trash2 className="h-3.5 w-3.5 text-destructive" />
          </Button>
        </div>
      </div>
      {check.details}
    </div>
  );
}

function CredentialsCard({
  title,
  description,
  icon,
  providers,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  providers: { value: CredentialProvider; label: string }[];
}) {
  const qc = useQueryClient();
  const t = useT("settings");
  const [provider, setProvider] = useState<CredentialProvider>(
    providers[0].value,
  );
  // The row saved last tests itself once (spec 28 phase 4).
  const [justSavedId, setJustSavedId] = useState<string | null>(null);

  const credentials = useQuery({
    queryKey: ["cloud-credentials"],
    queryFn: getCredentials,
  });

  const invalidate = () => invalidateCredentialQueries(qc);

  const deleteMutation = useMutation({
    mutationFn: (credentialId: string) => deleteCredential(credentialId),
    onSuccess: invalidate,
  });

  const wanted = new Set(providers.map((p) => p.value));
  const list = (credentials.data ?? []).filter((c) => wanted.has(c.provider));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {icon}
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {credentials.isLoading ? (
          <div className="text-sm text-muted-foreground">
            {t("cloudCredsLoading")}
          </div>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("cloudCredsNone")}
          </p>
        ) : (
          <div className="space-y-2">
            {list.map((cred) => (
              <CredentialRow
                key={cred.id}
                cred={cred}
                onDelete={() => deleteMutation.mutate(cred.id)}
                deleting={deleteMutation.isPending}
                justSaved={cred.id === justSavedId}
              />
            ))}
          </div>
        )}
        {deleteMutation.isError && (
          <p className="text-xs text-destructive">
            {(deleteMutation.error as Error).message}
          </p>
        )}

        <div className="space-y-2 rounded-md border border-border/50 p-3">
          <Label className="text-xs font-medium">{t("cloudCredsAdd")}</Label>
          {providers.length > 1 && (
            <Select
              value={provider}
              onValueChange={(v) => v && setProvider(v as CredentialProvider)}
            >
              <SelectTrigger className="w-40">
                <SelectValue>
                  {(value) => sandboxProviderLabel(value as CredentialProvider)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {providers.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <NewCredentialForm
            provider={provider}
            onSaved={(created) => {
              setJustSavedId(created.id);
              invalidate();
            }}
          />
        </div>
      </CardContent>
    </Card>
  );
}

export function CloudCredentialsSection() {
  const t = useT("settings");
  return (
    <CredentialsCard
      title={t("cloudCredsCloudTitle")}
      description={t("cloudCredsCloudDesc")}
      icon={<Cloud className="h-5 w-5" />}
      providers={SANDBOX_PROVIDERS}
    />
  );
}

export function GitCredentialsSection() {
  const t = useT("settings");
  return (
    <CredentialsCard
      title={t("cloudCredsGitTitle")}
      description={t("cloudCredsGitDesc")}
      icon={<GitBranch className="h-5 w-5" />}
      providers={GIT_CREDENTIAL_PROVIDERS}
    />
  );
}

export function ClaudeCredentialsSection() {
  const t = useT("settings");
  return (
    <CredentialsCard
      title={t("cloudCredsClaudeTitle")}
      description={t("cloudCredsClaudeDesc")}
      icon={<Bot className="h-5 w-5" />}
      providers={CLAUDE_CREDENTIAL_PROVIDERS}
    />
  );
}

export function TailscaleCredentialsSection() {
  const t = useT("settings");
  return (
    <CredentialsCard
      title={t("cloudCredsTailscaleTitle")}
      description={t("cloudCredsTailscaleDesc")}
      icon={<Network className="h-5 w-5" />}
      providers={TAILSCALE_CREDENTIAL_PROVIDERS}
    />
  );
}

export function LlmCredentialsSection() {
  const t = useT("settings");
  return (
    <CredentialsCard
      title={t("cloudCredsLlmTitle")}
      description={t("cloudCredsLlmDesc")}
      icon={<KeyRound className="h-5 w-5" />}
      providers={LLM_UI_PROVIDERS}
    />
  );
}

/**
 * One provider's credentials, in the Vault's catalog look (spec 39): the saved
 * ones in a card, each with its Test and delete, then a card to add another.
 */
export function ProviderCredentials({ provider }: { provider: CredentialProvider }) {
  const qc = useQueryClient();
  const t = useT("settings");
  const tc = useT("common");
  const [justSavedId, setJustSavedId] = useState<string | null>(null);
  const credentials = useQuery({ queryKey: ["cloud-credentials"], queryFn: getCredentials });
  const invalidate = () => invalidateCredentialQueries(qc);
  const deleteMutation = useMutation({
    mutationFn: (credentialId: string) => deleteCredential(credentialId),
    onSuccess: invalidate,
  });
  const list = (credentials.data ?? []).filter((c) => c.provider === provider);
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h4 className="px-1 text-[12px] text-muted-foreground">{t("cloudCredsSavedCount", { count: list.length })}</h4>
        {credentials.isLoading ? (
          <p className="px-1 text-[12.5px] text-muted-foreground">{tc("loading")}</p>
        ) : list.length === 0 ? (
          <p className="rounded-xl border border-border bg-card/60 px-3 py-2.5 text-[12.5px] text-muted-foreground">
            {t("cloudCredsNoneYet")}
          </p>
        ) : (
          <div className="space-y-2">
            {list.map((cred) => (
              <CredentialRow
                key={cred.id}
                cred={cred}
                onDelete={() => deleteMutation.mutate(cred.id)}
                deleting={deleteMutation.isPending}
                justSaved={cred.id === justSavedId}
              />
            ))}
          </div>
        )}
        {deleteMutation.isError && <p className="px-1 text-xs text-destructive">{(deleteMutation.error as Error).message}</p>}
      </div>
      <div className="space-y-2">
        <h4 className="px-1 text-[12px] text-muted-foreground">{t("cloudCredsAddOne")}</h4>
        <div className="rounded-xl border border-border bg-card/60 p-3">
          <NewCredentialForm
            provider={provider}
            onSaved={(created) => {
              setJustSavedId(created.id);
              invalidate();
            }}
          />
        </div>
      </div>
    </div>
  );
}
