"use client";

// Settings, laid out as an instrument panel: a grouped rail that shows at a
// glance what is wired (configured counters per section, inherited markers)
// and a single reading column per section. It lives in a modal over the bots
// view (spec 39) — Nexus has no other page — and remembers the last section.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AppWindow,
  Bot,
  Columns3,
  Cloud,
  DatabaseBackup,
  Terminal as TerminalIcon,
  GitBranch,
  MessageSquare,
  Plug,
  ShieldCheck,
  Blocks,
  Box,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Container,
  Info,
  Search,
  Server,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/provider";
import type { Key, Translator } from "@/i18n/translate";
import { AboutSection } from "@/components/settings/about";
import { ApiTokensSection } from "@/components/settings/api-tokens";
import { BackupMigrationSection } from "@/components/settings/backup-migration";
import { AppearanceSection } from "@/components/settings/appearance";
import { DesktopAppSection } from "@/components/settings/desktop-app";
import { EmbeddingsSection } from "@/components/settings/embeddings";
import { DockerEndpointsSection } from "@/components/settings/docker-endpoints";
import { NexusHostsSection } from "@/components/settings/nexus-hosts";
import { SandboxNamingSection } from "@/components/settings/sandbox-naming";
import { TerminalShellSection } from "@/components/settings/terminal-shell";
import { ConnectApps } from "@/components/connectors/connect-apps";
import { ChannelsAndAccounts } from "@/components/settings/channels-accounts";
import { ProviderCatalog } from "@/components/settings/provider-catalog";
import { VaultSection } from "@/components/vault/vault-section";
import { WorkspacesSection } from "@/components/workspaces/workspaces-section";

type Setting = {
  id: string;
  key: string;
  value: string;
  provider: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** Row inherited from the Personal workspace (API marks it). */
  inherited?: boolean;
};

type Provider = {
  name: string;
  key: string;
  description: string;
  placeholder: string;
};

const AI_PROVIDERS: Provider[] = [
  {
    name: "Anthropic (Claude)",
    key: "anthropic_api_key",
    description: "API key for Claude AI models",
    placeholder: "sk-ant-api03-...",
  },
  {
    name: "OpenAI",
    key: "openai_api_key",
    description: "API key for GPT models",
    placeholder: "sk-...",
  },
  {
    name: "xAI (Grok)",
    key: "xai_api_key",
    description: "API key for Grok models",
    placeholder: "xai-...",
  },
  {
    name: "Z.ai (GLM)",
    key: "zai_api_key",
    description: "API key for GLM models (global fallback for sandboxes)",
    placeholder: "Z.ai API key",
  },
  {
    name: "Codex",
    key: "codex_api_key",
    description: "API key for Codex AI models",
    placeholder: "codex-...",
  },
  {
    name: "Ollama URL",
    key: "ollama_url",
    description: "Base URL for Ollama server",
    placeholder: "http://localhost:11434",
  },
  {
    name: "LM Studio URL",
    key: "lmstudio_url",
    description: "Base URL for LM Studio server",
    placeholder: "http://localhost:1234",
  },
];

const TELEGRAM_PROVIDERS: Provider[] = [
  {
    name: "Telegram Bot",
    key: "telegram_bot_token",
    description:
      "Bot token from @BotFather — task notifications and remote control from your phone",
    placeholder: "123456789:AAF...",
  },
  {
    name: "Telegram Chat ID",
    key: "telegram_chat_id",
    description:
      "Default chat for notifications (message your bot /start to get it). Projects can override it with their own chat in sandbox settings",
    placeholder: "123456789",
  },
];

const SLACK_PROVIDERS: Provider[] = [
  {
    name: "Slack Bot Token",
    key: "slack_bot_token",
    description:
      "Bot User OAuth Token (xoxb-…) from api.slack.com/apps — scopes: chat:write, files:write, channels:read, channels:manage, channels:history (+ groups:read/history for private channels). Invite the bot to the channel",
    placeholder: "xoxb-...",
  },
  {
    name: "Slack App Token",
    key: "slack_app_token",
    description:
      "App-level token (xapp-…) with connections:write — enables Socket Mode so replying in a notification's thread sends the follow-up. Enable Socket Mode and subscribe to message.channels/message.groups events in the app config",
    placeholder: "xapp-...",
  },
  {
    name: "Slack Channel",
    key: "slack_channel_id",
    description:
      "Default channel for notifications — the name works (deploys or #deploys), an ID too. Projects can pick their own channel in sandbox settings",
    placeholder: "#nexux-notifications",
  },
];

// One flat list still feeds the rail's n/m counter.
const COMMUNICATION_PROVIDERS: Provider[] = [
  ...TELEGRAM_PROVIDERS,
  ...SLACK_PROVIDERS,
];

const SETTINGS_TABS = [
  "ai",
  "cloud",
  "git",
  "communications",
  "integrations",
  "terminal",
  "appearance",
  "desktop",
  "backup",
  "vault",
  "connectors",
  "machines",
  "api",
  "workspaces",
  "about",
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];
const TAB_STORAGE_KEY = "nexux:settings:tab";

/**
 * Three panels over the bots view (spec 39): every key and login in the
 * Vault, everything Nexus talks to in Connect apps, and what this machine
 * itself needs in Settings.
 */
export type SettingsPanelKind = "vault" | "apps" | "settings";
const PANEL_SECTIONS: Record<SettingsPanelKind, readonly SettingsTab[]> = {
  vault: ["vault", "ai", "cloud", "git"],
  apps: ["connectors", "communications", "integrations"],
  // Everything in one place: the Vault and Connect apps live here too now.
  settings: [
    "vault", "ai", "cloud", "git",
    "connectors", "communications", "integrations",
    "workspaces", "machines", "api", "terminal", "appearance", "desktop", "backup", "about",
  ],
};
const PANEL_COPY: Record<SettingsPanelKind, { title: Key<"settings"> | null; subtitle: Key<"settings"> }> = {
  vault: { title: "settingsPanelVaultTitle", subtitle: "settingsPanelVaultSubtitle" },
  apps: { title: "settingsPanelAppsTitle", subtitle: "settingsPanelAppsSubtitle" },
  settings: { title: null, subtitle: "settingsPanelSettingsSubtitle" },
};

/** Which panel shows a section — where an old ?tab= link should land. */
export function panelOf(tab: string | null): SettingsPanelKind {
  if (PANEL_SECTIONS.settings.includes(tab as SettingsTab)) return "settings";
  for (const [panel, tabs] of Object.entries(PANEL_SECTIONS) as [SettingsPanelKind, readonly SettingsTab[]][]) {
    if ((tabs as readonly string[]).includes(tab ?? "")) return panel;
  }
  return "settings";
}
const isSettingsTab = (v: string | null): v is SettingsTab =>
  (SETTINGS_TABS as readonly string[]).includes(v ?? "");

type NavItem = {
  id: SettingsTab;
  label: Key<"settings">;
  icon: typeof Bot;
  description: Key<"settings">;
  /** KV keys whose configured count the rail shows for this section. */
  keys?: Provider[];
};

// The rail's mental model: what thinks (providers), what talks (channels &
// apps), what the machine itself needs (system).
const NAV_GROUPS: Array<{ label: Key<"settings">; items: NavItem[] }> = [
  {
    label: "settingsPanelGroupVault",
    items: [
      {
        id: "vault",
        label: "settingsPanelTabVault",
        icon: ShieldCheck,
        description: "settingsPanelTabVaultDesc",
      },
      {
        id: "ai",
        label: "settingsPanelTabAi",
        icon: Bot,
        description: "settingsPanelTabAiDesc",
        keys: AI_PROVIDERS,
      },
      {
        id: "cloud",
        label: "settingsPanelTabCloud",
        icon: Cloud,
        description: "settingsPanelTabCloudDesc",
      },
      {
        id: "git",
        label: "settingsPanelTabGit",
        icon: GitBranch,
        description: "settingsPanelTabGitDesc",
      },
    ],
  },
  {
    label: "settingsPanelGroupApps",
    items: [
      {
        id: "connectors",
        label: "settingsPanelTabConnectors",
        icon: Blocks,
        description: "settingsPanelTabConnectorsDesc",
      },
      {
        id: "communications",
        label: "settingsPanelTabCommunications",
        icon: MessageSquare,
        description: "settingsPanelTabCommunicationsDesc",
        keys: COMMUNICATION_PROVIDERS,
      },
      {
        id: "integrations",
        label: "settingsPanelTabIntegrations",
        icon: Plug,
        description: "settingsPanelTabIntegrationsDesc",
      },
    ],
  },
  {
    label: "settingsPanelGroupSystem",
    items: [
      {
        id: "workspaces",
        label: "settingsPanelTabWorkspaces",
        icon: Boxes,
        description: "settingsPanelTabWorkspacesDesc",
      },
      {
        id: "machines",
        label: "settingsPanelTabMachines",
        icon: Cloud,
        description: "settingsPanelTabMachinesDesc",
      },
      {
        id: "api",
        label: "settingsPanelTabApi",
        icon: Plug,
        description: "settingsPanelTabApiDesc",
      },
      {
        id: "terminal",
        label: "settingsPanelTabTerminal",
        icon: TerminalIcon,
        description: "settingsPanelTabTerminalDesc",
      },
      {
        id: "appearance",
        label: "settingsPanelTabAppearance",
        icon: Columns3,
        description: "settingsPanelTabAppearanceDesc",
      },
      {
        id: "desktop",
        label: "settingsPanelTabDesktop",
        icon: AppWindow,
        description: "settingsPanelTabDesktopDesc",
      },
      {
        id: "backup",
        label: "settingsPanelTabBackup",
        icon: DatabaseBackup,
        description: "settingsPanelTabBackupDesc",
      },
      {
        id: "about",
        label: "settingsPanelTabAbout",
        icon: Info,
        description: "settingsPanelTabAboutDesc",
      },
    ],
  },
];

/** Every section, flat — what ⌘K offers under "Settings". */
export function settingsSections(t: Translator<"settings">) {
  return NAV_GROUPS.flatMap((g) =>
    g.items.map(({ id, label, icon, description }) => ({
      id,
      label: t(label),
      icon,
      description: t(description),
      group: t(g.label),
    })),
  );
}

type SubPage = {
  id: string;
  name: Key<"settings">;
  tagline: Key<"settings">;
  icon: typeof Bot;
  render: () => React.ReactNode;
};

/** Machines and Backup hold several things: a list of them, each opening its own page (as Connect apps). */
const SUB_PAGES: Partial<Record<SettingsTab, SubPage[]>> = {
  machines: [
    {
      id: "docker",
      name: "settingsPanelSubDocker",
      tagline: "settingsPanelSubDockerTagline",
      icon: Container,
      render: () => <DockerEndpointsSection />,
    },
    {
      id: "naming",
      name: "settingsPanelSubNaming",
      tagline: "settingsPanelSubNamingTagline",
      icon: Box,
      render: () => <SandboxNamingSection />,
    },
    {
      id: "search",
      name: "settingsPanelSubSearch",
      tagline: "settingsPanelSubSearchTagline",
      icon: Search,
      render: () => <EmbeddingsSection />,
    },
  ],
  backup: [
    {
      id: "hosts",
      name: "settingsPanelSubHosts",
      tagline: "settingsPanelSubHostsTagline",
      icon: Server,
      render: () => <NexusHostsSection />,
    },
    {
      id: "migration",
      name: "settingsPanelSubMigration",
      tagline: "settingsPanelSubMigrationTagline",
      icon: DatabaseBackup,
      render: () => <BackupMigrationSection />,
    },
  ],
};

function SubPageList({ pages, back }: { pages: SubPage[]; back: string }) {
  const t = useT("settings");
  const [openId, setOpenId] = useState<string | null>(null);
  const open = pages.find((p) => p.id === openId);
  if (open) {
    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => setOpenId(null)}
          className="flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          {back}
        </button>
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-card">
            <open.icon className="h-5 w-5 text-muted-foreground" />
          </span>
          <div className="min-w-0">
            <h3 className="text-[16px] font-semibold">{t(open.name)}</h3>
            <p className="text-[12.5px] text-muted-foreground">{t(open.tagline)}</p>
          </div>
        </div>
        <div className="nexux-flat nexux-sub space-y-6">{open.render()}</div>
      </div>
    );
  }
  return (
    <div className="grid gap-x-6 sm:grid-cols-2">
      {pages.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => setOpenId(p.id)}
          className="group flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left transition-colors hover:bg-accent/50"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card">
            <p.icon className="h-4.5 w-4.5 text-muted-foreground" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13.5px] font-medium">{t(p.name)}</span>
            <span className="block truncate text-[12px] text-muted-foreground">{t(p.tagline)}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60 group-hover:text-foreground" />
        </button>
      ))}
    </div>
  );
}

export function isSettingsSection(value: string | null): value is SettingsTab {
  return isSettingsTab(value);
}

export function SettingsPanel({
  panel = "settings",
  initialTab,
  intent,
}: {
  panel?: SettingsPanelKind;
  initialTab?: string | null;
  /** Something to start on inside the section, e.g. "new-workspace". */
  intent?: string | null;
}) {
  const t = useT("settings");
  const tc = useT("common");
  const sections = PANEL_SECTIONS[panel];
  const inPanel = (v: string | null): v is SettingsTab => isSettingsTab(v) && sections.includes(v);
  const storageKey = `${TAB_STORAGE_KEY}:${panel}`;
  const navGroups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => sections.includes(i.id)) })).filter(
    (g) => g.items.length > 0,
  );
  const navItems = navGroups.flatMap((g) => g.items);
  // The section asked for (a deep link), else the last one opened here.
  const readTab = (): SettingsTab => {
    if (inPanel(initialTab ?? null)) return initialTab as SettingsTab;
    try {
      const stored = localStorage.getItem(storageKey);
      if (inPanel(stored)) return stored;
    } catch {
      // storage unavailable: the default section
    }
    return sections[0]!;
  };
  const [activeTab, setActiveTab] = useState<SettingsTab>(readTab);
  const setTab = (value: string) => {
    if (!inPanel(value)) return;
    setActiveTab(value);
    try {
      localStorage.setItem(storageKey, value);
    } catch {
      // not remembered, still switched
    }
  };
  // Counts on the rail ("2/3 configured") read the saved keys.
  const { data: settings = [] } = useQuery<Setting[]>({
    queryKey: ["settings"],
    queryFn: async () => {
      const res = await fetch("/api/settings");
      if (!res.ok) throw new Error("Failed to fetch settings");
      return res.json();
    },
  });

  const getSettingByKey = (key: string) => {
    return settings.find((s) => s.key === key);
  };

  const configuredCount = (providers: Provider[]) =>
    providers.filter((p) => getSettingByKey(p.key)).length;

  const active = navItems.find((i) => i.id === activeTab) ?? navItems[0]!;
  const ActiveIcon = active.icon;

  const navButton = (item: NavItem, compact: boolean) => {
    const Icon = item.icon;
    const isActive = item.id === activeTab;
    const count = item.keys ? configuredCount(item.keys) : null;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => setTab(item.id)}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "relative flex shrink-0 items-center gap-2.5 rounded-md text-[13px] transition-colors",
          compact ? "px-3 py-1.5" : "w-full px-2.5 py-1.5 text-left",
          isActive
            ? "bg-primary/10 text-foreground"
            : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
        )}
      >
        {/* The rail's active marker — a hairline of primary, not a pill. */}
        {isActive && !compact && (
          <span className="absolute top-1.5 bottom-1.5 -left-2 w-0.5 rounded-full bg-primary" />
        )}
        <Icon
          className={cn("h-4 w-4 shrink-0", isActive && "text-primary")}
        />
        <span className="truncate">{t(item.label)}</span>
        {count !== null && item.keys && (
          <span
            className={cn(
              "ml-auto font-mono text-[10px] tabular-nums",
              count > 0 ? "text-emerald-400/90" : "text-muted-foreground/60",
            )}
            title={t("settingsPanelConfigured", { count, total: item.keys.length })}
          >
            {count}/{item.keys.length}
          </span>
        )}
      </button>
    );
  };


  return (
    // Fills its box (the modal): the rail and the section scroll on their own.
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 gap-6">
          {/* ---- Rail (md+) -------------------------------------------- */}
          <nav
            aria-label={t("settingsPanelSectionsLabel")}
            className="hidden w-56 shrink-0 overflow-y-auto pb-4 md:block"
          >
            <h1 className="px-2.5 text-lg font-semibold tracking-tight">
              {PANEL_COPY[panel].title ? t(PANEL_COPY[panel].title) : tc("settings")}
            </h1>
            <p className="px-2.5 pb-2 text-xs text-muted-foreground">
              {t(PANEL_COPY[panel].subtitle)}
            </p>
            {navGroups.map((group) => (
              <div key={group.label}>
                <div className="px-2.5 pt-5 pb-1.5 text-[10px] font-semibold tracking-[0.14em] text-muted-foreground/70 uppercase">
                  {t(group.label)}
                </div>
                <div className="space-y-0.5">
                  {group.items.map((item) => navButton(item, false))}
                </div>
              </div>
            ))}
          </nav>

          {/* ---- Content ----------------------------------------------- */}
          <div className="min-w-0 flex-1 overflow-y-auto pr-1 pb-6">
            {/* Small screens get the sections as a scrollable pill row. */}
            <div className="mb-4 flex gap-1 overflow-x-auto pb-1 md:hidden">
              {navItems.map((item) => navButton(item, true))}
            </div>

            {/* Remounts per section so the entrance plays on every switch. */}
            <div
              key={activeTab}
              className="animate-in fade-in slide-in-from-bottom-2 space-y-6 duration-300"
            >
              <header className="flex items-start gap-3 border-b border-border/60 pb-4">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
                  <ActiveIcon className="h-4.5 w-4.5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base leading-tight font-semibold">
                    {t(active.label)}
                  </h2>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {t(active.description)}
                  </p>
                </div>
              </header>

              {activeTab === "ai" && <ProviderCatalog kind="ai" />}

              {activeTab === "cloud" && <ProviderCatalog kind="cloud" />}

              {activeTab === "workspaces" && <WorkspacesSection startNew={intent === "new-workspace"} />}

              {activeTab === "machines" && <SubPageList pages={SUB_PAGES.machines!} back={t("settingsPanelTabMachines")} />}

              {activeTab === "api" && (
                <div className="nexux-flat space-y-6">
                  <ApiTokensSection />
                </div>
              )}

              {activeTab === "git" && <ProviderCatalog kind="git" />}

              {activeTab === "communications" && <ChannelsAndAccounts kind="communications" />}

              {activeTab === "integrations" && <ChannelsAndAccounts kind="accounts" />}

              {activeTab === "terminal" && (
                <div className="nexux-flat space-y-6">
                  <TerminalShellSection />
                </div>
              )}

              {activeTab === "appearance" && (
                <div className="nexux-flat space-y-6">
                  <AppearanceSection />
                </div>
              )}

              {activeTab === "desktop" && (
                <div className="nexux-flat space-y-6">
                  <DesktopAppSection />
                </div>
              )}

              {activeTab === "vault" && <VaultSection />}

              {activeTab === "connectors" && <ConnectApps />}

              {/* Create the machine first, then move configuration onto it. */}
              {activeTab === "backup" && <SubPageList pages={SUB_PAGES.backup!} back={t("settingsPanelTabBackup")} />}

              {activeTab === "about" && (
                <div className="nexux-flat space-y-6">
                  <AboutSection />
                </div>
              )}
            </div>
          </div>
      </div>
    </div>
  );
}
