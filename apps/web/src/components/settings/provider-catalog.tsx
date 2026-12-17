"use client";

// Vault → AI providers, Cloud and Git (spec 39), in the same look as Connect
// apps: a list of providers with Connected / Connect, and one provider's page
// with how to get its key, the keys saved for it (each with its Test), and a
// form to add another. The keys themselves never leave this machine.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";

import { AppIcon } from "@/components/connectors/connect-apps";
import { KeysForm, type App } from "@/components/settings/channels-accounts";
import { ClaudeProfileSection } from "@/components/settings/claude-profile";
import { ProviderCredentials } from "@/components/settings/cloud-credentials";
import { HostModelSection } from "@/components/settings/host-model";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import type { CredentialProvider } from "@/services/sandbox";
import { getCredentials } from "@/services/sandbox";

type Entry = {
  id: string;
  name: string;
  tagline: string;
  steps?: string[];
  /** Saved credentials of this provider (the Credentials table). */
  credential?: CredentialProvider;
  /** Or keys kept as settings (local URLs, older single keys). */
  settings?: App;
  /** Or a page of its own. */
  page?: "host-model";
  /** More settings shown under its keys. */
  extra?: "claude-profile";
};

const legacy = (t: Translator<"settings">, key: string, providerName: string, label: string, placeholder: string): App => ({
  id: key,
  name: label,
  tagline: "",
  providerName,
  fields: [{ key, label, help: t("providerCatalogWorkspaceKeyHelp"), placeholder, secret: !key.endsWith("_url") }],
});

const catalog = (t: Translator<"settings">): Record<"ai" | "cloud" | "git", Entry[]> => ({
  ai: [
    {
      id: "claude",
      name: "Claude Code",
      tagline: t("providerCatalogClaudeTagline"),
      credential: "claude",
      steps: [t("providerCatalogClaudeStep1"), t("providerCatalogClaudeStep2")],
      extra: "claude-profile",
    },
    {
      id: "host-model",
      name: t("providerCatalogHostModelName"),
      tagline: t("providerCatalogHostModelTagline"),
      page: "host-model",
    },
    {
      id: "anthropic-key",
      name: "Anthropic API",
      tagline: t("providerCatalogAnthropicTagline"),
      credential: "anthropic-key",
      settings: legacy(t, "anthropic_api_key", "Anthropic (Claude)", t("providerCatalogWorkspaceKeyOlder"), "sk-ant-…"),
    },
    {
      id: "openai",
      name: "OpenAI",
      tagline: t("providerCatalogOpenaiTagline"),
      credential: "openai",
      settings: legacy(t, "openai_api_key", "OpenAI", t("providerCatalogWorkspaceKeyOlder"), "sk-…"),
    },
    { id: "openrouter", name: "OpenRouter", tagline: t("providerCatalogOpenrouterTagline"), credential: "openrouter" },
    { id: "google", name: "Google Gemini", tagline: t("providerCatalogGoogleTagline"), credential: "google" },
    {
      id: "xai-llm",
      name: "xAI (Grok)",
      tagline: t("providerCatalogXaiTagline"),
      credential: "xai-llm",
      settings: legacy(t, "xai_api_key", "xAI (Grok)", t("providerCatalogWorkspaceKeyOlder"), "xai-…"),
    },
    {
      id: "zai",
      name: "Z.ai (GLM)",
      tagline: t("providerCatalogZaiTagline"),
      credential: "zai",
      settings: legacy(t, "zai_api_key", "Z.ai (GLM)", t("providerCatalogWorkspaceKeyOlder"), "…"),
    },
    { id: "codex", name: "Codex", tagline: t("providerCatalogCodexTagline"), settings: legacy(t, "codex_api_key", "Codex", t("providerCatalogApiKey"), "sk-…") },
    {
      id: "ollama",
      name: "Ollama",
      tagline: t("providerCatalogOllamaTagline"),
      settings: legacy(t, "ollama_url", "Ollama URL", t("providerCatalogServerUrl"), "http://localhost:11434"),
    },
    {
      id: "lmstudio",
      name: "LM Studio",
      tagline: t("providerCatalogLmstudioTagline"),
      settings: legacy(t, "lmstudio_url", "LM Studio URL", t("providerCatalogServerUrl"), "http://localhost:1234"),
    },
  ],
  cloud: [
    {
      id: "civo",
      name: "Civo",
      tagline: t("providerCatalogCivoTagline"),
      credential: "civo",
      steps: [t("providerCatalogCivoStep1"), t("providerCatalogCivoStep2")],
    },
    {
      id: "aws",
      name: "AWS",
      tagline: t("providerCatalogAwsTagline"),
      credential: "aws",
      steps: [t("providerCatalogAwsStep1"), t("providerCatalogAwsStep2")],
    },
    {
      id: "tailscale",
      name: "Tailscale",
      tagline: t("providerCatalogTailscaleTagline"),
      credential: "tailscale",
      steps: [t("providerCatalogTailscaleStep1"), t("providerCatalogTailscaleStep2")],
    },
  ],
  git: [
    {
      id: "github",
      name: "GitHub",
      tagline: t("providerCatalogGithubTagline"),
      credential: "github",
      steps: [t("providerCatalogGithubStep1"), t("providerCatalogGithubStep2")],
    },
    {
      id: "gitlab",
      name: "GitLab",
      tagline: t("providerCatalogGitlabTagline"),
      credential: "gitlab",
      steps: [t("providerCatalogGitlabStep1"), t("providerCatalogGitlabStep2")],
    },
    {
      id: "bitbucket",
      name: "Bitbucket",
      tagline: t("providerCatalogBitbucketTagline"),
      credential: "bitbucket",
      steps: [t("providerCatalogBitbucketStep1")],
    },
  ],
});

export function ProviderCatalog({ kind }: { kind: "ai" | "cloud" | "git" }) {
  const t = useT("settings");
  const entries = catalog(t)[kind];
  const [openId, setOpenId] = useState<string | null>(null);
  const credentials = useQuery({ queryKey: ["cloud-credentials"], queryFn: getCredentials });
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: async () => {
      const res = await fetch("/api/settings");
      return res.ok ? ((await res.json()) as { key: string }[]) : [];
    },
  });
  const status = (e: Entry): string | null => {
    const n = e.credential ? (credentials.data ?? []).filter((c) => c.provider === e.credential).length : 0;
    const keys = (e.settings?.fields ?? []).filter((f) => settings.data?.some((s) => s.key === f.key)).length;
    if (n) return t("providerCatalogKeys", { count: n });
    if (keys) return t("providerCatalogConnected");
    return null;
  };
  const open = entries.find((e) => e.id === openId);

  if (open) {
    const s = status(open);
    return (
      <div className="space-y-5">
        <button type="button" onClick={() => setOpenId(null)} className="flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-3.5 w-3.5" />
          {t("providerCatalogAllProviders")}
        </button>
        <div className="flex items-center gap-3">
          <AppIcon id={open.id} size={48} />
          <div className="min-w-0 flex-1">
            <h3 className="text-[16px] font-semibold">{open.name}</h3>
            <p className="text-[12.5px] text-muted-foreground">{open.tagline}</p>
          </div>
          {s && <span className="text-[12.5px] font-medium text-emerald-500">{s}</span>}
        </div>
        {open.steps && (
          <ol className="list-decimal space-y-1.5 rounded-2xl border border-border bg-card/60 py-3.5 pr-4 pl-9 text-[12.5px] text-muted-foreground">
            {open.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        )}
        {open.page === "host-model" && <HostModelSection />}
        {open.credential && <ProviderCredentials provider={open.credential} />}
        {open.extra === "claude-profile" && <ClaudeProfileSection />}
        {open.settings && (
          <div className="space-y-2">
            {open.credential && <h4 className="px-1 text-[12px] text-muted-foreground">{t("providerCatalogWorkspaceKeyOlderSetup")}</h4>}
            <KeysForm app={open.settings} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-x-6 sm:grid-cols-2">
      {entries.map((e) => {
        const s = status(e);
        return (
          <button
            key={e.id}
            type="button"
            onClick={() => setOpenId(e.id)}
            className="group flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left transition-colors hover:bg-accent/50"
          >
            <AppIcon id={e.id} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium">{e.name}</span>
              <span className="block truncate text-[12px] text-muted-foreground">{e.tagline}</span>
            </span>
            {e.page ? (
              <span className="shrink-0 rounded-full bg-accent px-4 py-1.5 text-[12.5px] font-medium group-hover:bg-accent/80">{t("providerCatalogChoose")}</span>
            ) : s ? (
              <span className="shrink-0 px-3 text-[12.5px] font-medium text-emerald-500">{s}</span>
            ) : (
              <span className="shrink-0 rounded-full bg-accent px-4 py-1.5 text-[12.5px] font-medium group-hover:bg-accent/80">{t("providerCatalogConnect")}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
