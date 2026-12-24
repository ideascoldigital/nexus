"use client";

// Global ⌘K palette: jump to a bot, a project's chat, another workspace or a
// Settings section, search anything — every chat's messages and, when a
// project is open, its semantic index (code, features, document) — in one
// list, and the quick actions: light/dark, the theme and the language. The
// theme and language open their own page; typing a palette's or a language's
// name finds it from the first page too.
//
// Mounted by the bots view (where it opens bots and Settings in place) and by
// the dashboard's header (where those go through /bots links).

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  FileCode2,
  FileText,
  FolderKanban,
  Languages,
  ListTodo,
  MessageSquare,
  MessageSquareCode,
  Monitor,
  Moon,
  Palette,
  Plus,
  Settings,
  Sun,
} from "lucide-react";

import { BotAvatar } from "@/components/bots/bot-avatar";
import { THEME_NAME_KEY, ThemePreview } from "@/components/settings/appearance";
import { settingsSections } from "@/components/settings/settings-panel";
import { defaultFilter } from "cmdk";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { useResolvedTheme } from "@/hooks/use-resolved-theme";
import { LOCALES, LOCALE_NAMES } from "@/i18n/locale";
import { useLocale, useSetLocale, useT } from "@/i18n/provider";
import {
  DARK_THEMES,
  darkThemeStore,
  LIGHT_THEMES,
  lightThemeStore,
  pickDarkTheme,
  pickLightTheme,
  themeStore,
  type DarkTheme,
  type LightTheme,
  type Theme,
} from "@/lib/appearance";
import type { ChatHit } from "@/lib/chat-search";
import { getBots, type BotListItem } from "@/services/bots";
import {
  getProjects,
  searchProject,
  type GroupedSearchResults,
} from "@/services/projects";

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** ⌘K / Ctrl+K toggles the palette, from anywhere on the page. */
export function usePaletteShortcut(setOpen: (fn: (open: boolean) => boolean) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);
}

const when = (iso: string, locale: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString(locale, { day: "numeric", month: "short" });
};

type Page = "theme" | "language" | null;

const shortcut = "ml-auto font-mono text-[10px] text-muted-foreground";

/**
 * Light/dark, the theme and the language. On the first page: the toggle and the
 * two pages, plus — once something is typed — every option, so "midnight" or
 * "español" is found without opening a page.
 */
function QuickActions({
  page,
  setPage,
  searching,
  close,
}: {
  page: Page;
  setPage: (page: Page) => void;
  searching: boolean;
  close: () => void;
}) {
  const t = useT("layout");
  const ts = useT("settings");
  const mode = useSyncExternalStore(themeStore.subscribe, themeStore.get, () => "dark" as Theme);
  const dark = useSyncExternalStore(darkThemeStore.subscribe, darkThemeStore.get, () => "nexus" as DarkTheme);
  const light = useSyncExternalStore(lightThemeStore.subscribe, lightThemeStore.get, () => "nexus" as LightTheme);
  const resolved = useResolvedTheme();
  const locale = useLocale();
  const setLocale = useSetLocale();

  const tick = (on: boolean) => (on ? <Check className="ml-auto h-3.5 w-3.5 text-primary" /> : null);
  const modes = [
    { id: "dark" as const, label: ts("appearanceThemeDark"), icon: Moon },
    { id: "light" as const, label: ts("appearanceThemeLight"), icon: Sun },
    { id: "system" as const, label: ts("appearanceThemeSystem"), icon: Monitor },
  ];
  const paletteItems = (kind: "dark" | "light", prefixed: boolean) => {
    const themes = kind === "dark" ? DARK_THEMES : LIGHT_THEMES;
    const current = kind === "dark" ? dark : light;
    return (Object.keys(themes) as Array<DarkTheme | LightTheme>).map((id) => {
      const name = ts(THEME_NAME_KEY[id]);
      const label = prefixed ? t(kind === "dark" ? "paletteDarkThemeItem" : "paletteLightThemeItem", { name }) : name;
      return (
        <CommandItem
          key={`${kind}-${id}`}
          value={`theme ${kind} ${id}`}
          keywords={[label, name, id, "theme", "tema", kind]}
          // The page stays open, so the next one can be tried while this one shows.
          onSelect={() => (kind === "dark" ? pickDarkTheme(id as DarkTheme) : pickLightTheme(id as LightTheme))}
        >
          <ThemePreview swatch={(themes as Record<string, (typeof DARK_THEMES)["nexus"]>)[id]!} className="h-4 w-6 shrink-0" />
          <span className="truncate">{label}</span>
          {tick(id === current)}
        </CommandItem>
      );
    });
  };
  const languageItems = (prefixed: boolean) =>
    LOCALES.map((l) => {
      const label = prefixed ? t("paletteLanguageItem", { name: LOCALE_NAMES[l] }) : LOCALE_NAMES[l];
      return (
        <CommandItem
          key={`lang-${l}`}
          value={`language ${l}`}
          keywords={[label, LOCALE_NAMES[l], "language", "idioma", l]}
          onSelect={() => {
            setLocale(l);
            close();
          }}
        >
          <Languages className="h-3.5 w-3.5" />
          <span className="truncate">{label}</span>
          {tick(l === locale)}
        </CommandItem>
      );
    });

  if (page === "theme") {
    return (
      <>
        <CommandGroup heading={t("paletteThemeMode")}>
          {modes.map((m) => (
            <CommandItem key={m.id} value={`mode ${m.id}`} keywords={[m.label, m.id]} onSelect={() => themeStore.set(m.id)}>
              <m.icon className="h-3.5 w-3.5" />
              {m.label}
              {tick(m.id === mode)}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading={ts("appearanceDarkPalette")}>{paletteItems("dark", false)}</CommandGroup>
        <CommandGroup heading={ts("appearanceLightPalette")}>{paletteItems("light", false)}</CommandGroup>
      </>
    );
  }
  if (page === "language") {
    return <CommandGroup heading={t("paletteLanguage")}>{languageItems(false)}</CommandGroup>;
  }

  const toLight = resolved === "dark";
  return (
    <>
      <CommandGroup heading={t("paletteQuickActions")}>
        <CommandItem
          value="toggle mode"
          keywords={[t(toLight ? "paletteToLight" : "paletteToDark"), "theme", "tema", "dark", "light", "oscuro", "claro", "mode", "modo"]}
          onSelect={() => {
            themeStore.set(toLight ? "light" : "dark");
            close();
          }}
        >
          {toLight ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          {t(toLight ? "paletteToLight" : "paletteToDark")}
        </CommandItem>
        <CommandItem
          value="change theme"
          keywords={[t("paletteChangeTheme"), "theme", "tema", "palette", "paleta", "colors", "colores"]}
          onSelect={() => setPage("theme")}
        >
          <Palette className="h-3.5 w-3.5" />
          {t("paletteChangeTheme")}
          <span data-slot="command-shortcut" className={shortcut}>
            {ts(THEME_NAME_KEY[resolved === "dark" ? dark : light])}
          </span>
        </CommandItem>
        <CommandItem
          value="change language"
          keywords={[t("paletteChangeLanguage"), "language", "idioma", "english", "español"]}
          onSelect={() => setPage("language")}
        >
          <Languages className="h-3.5 w-3.5" />
          {t("paletteChangeLanguage")}
          <span data-slot="command-shortcut" className={shortcut}>
            {LOCALE_NAMES[locale]}
          </span>
        </CommandItem>
      </CommandGroup>
      {searching && (
        <CommandGroup heading={t("paletteThemesAndLanguages")}>
          {paletteItems("dark", true)}
          {paletteItems("light", true)}
          {languageItems(true)}
        </CommandGroup>
      )}
    </>
  );
}

const KIND_LABEL = {
  code: "paletteKindCode",
  feature: "paletteKindFeature",
  document: "paletteKindDocument",
  chat: "paletteKindChat",
} as const;

export function CommandPalette({
  open,
  onOpenChange,
  projectId: projectIdProp,
  onOpenBot,
  onOpenSettings,
  onNewBot,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The project to search semantically; defaults to the one in the URL. */
  projectId?: string | null;
  /** Open a bot's chat in place; without it, a /bots link. */
  onOpenBot?: (botId: string) => void;
  /** Open a Settings section in place; without it, a /bots link. */
  onOpenSettings?: (tab: string) => void;
  onNewBot?: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const t = useT("layout");
  const tc = useT("common");
  const ts = useT("settings");
  const sections = useMemo(() => settingsSections(ts), [ts]);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<Page>(null);
  const debouncedQuery = useDebounced(query.trim(), 250);

  const urlProjectId = useMemo(() => {
    const m = pathname.match(/^\/projects\/([^/?]+)/);
    return m && m[1] !== "new" ? m[1] : null;
  }, [pathname]);
  const projectId = projectIdProp !== undefined ? projectIdProp : urlProjectId;

  useEffect(() => {
    if (!open) {
      setQuery("");
      setPage(null);
    }
  }, [open]);

  const openPage = useCallback((next: Page) => {
    setQuery("");
    setPage(next);
  }, []);

  // Same key as the bots view's inbox, so it is usually already loaded.
  const bots = useQuery({ queryKey: ["bots"], queryFn: getBots, enabled: open, staleTime: 10_000 });
  const projects = useQuery({ queryKey: ["projects"], queryFn: getProjects, enabled: open, staleTime: 30_000 });
  const workspaces = useQuery({
    queryKey: ["workspaces"],
    queryFn: async () => {
      const res = await fetch("/api/workspaces");
      if (!res.ok) throw new Error("Failed to load workspaces");
      return res.json() as Promise<{
        activeId: string;
        workspaces: Array<{ id: string; name: string; icon: string | null; logo: string | null; projectCount: number }>;
      }>;
    },
    enabled: open,
    staleTime: 30_000,
  });

  const chats = useQuery({
    queryKey: ["palette-chats", debouncedQuery],
    queryFn: async () => {
      const res = await fetch(`/api/search?q=${encodeURIComponent(debouncedQuery)}`);
      if (!res.ok) throw new Error("search failed");
      return ((await res.json()) as { chats: ChatHit[] }).chats;
    },
    enabled: open && debouncedQuery.length >= 2,
    staleTime: 15_000,
    retry: false,
  });

  const semantic = useQuery<GroupedSearchResults>({
    queryKey: ["palette-search", projectId, debouncedQuery],
    queryFn: () => searchProject(projectId!, debouncedQuery, { k: 5 }),
    enabled: open && Boolean(projectId) && debouncedQuery.length > 2,
    staleTime: 30_000,
    retry: false,
  });

  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const go = useCallback(
    (href: string) => {
      close();
      router.push(href);
    },
    [close, router],
  );
  const openBot = useCallback(
    (id: string) => {
      close();
      if (onOpenBot) onOpenBot(id);
      else router.push(`/bots?bot=${encodeURIComponent(id)}`);
    },
    [close, onOpenBot, router],
  );
  const openSettings = useCallback(
    (tab: string) => {
      close();
      if (onOpenSettings) onOpenSettings(tab);
      else router.push(`/bots?settings=1&tab=${encodeURIComponent(tab)}`);
    },
    [close, onOpenSettings, router],
  );
  const switchWorkspace = useCallback(async (id: string) => {
    await fetch("/api/workspaces/activate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    window.location.href = window.location.pathname.startsWith("/bots") ? "/bots" : "/";
  }, []);

  // A project is opened through its chat (spec 39); one without a chat falls
  // back to its dashboard page.
  const { teammates, projectRows } = useMemo(() => {
    const list = bots.data ?? [];
    const chatOf = new Map<string, BotListItem>();
    for (const b of list) if (b.kind === "nexus" && b.projectId) chatOf.set(b.projectId, b);
    return {
      teammates: list.filter((b) => !(b.kind === "nexus" && b.projectId)),
      projectRows: (projects.data ?? []).map((p) => ({ project: p, chat: chatOf.get(p.id) ?? null })),
    };
  }, [bots.data, projects.data]);

  const semanticItems = useMemo(() => {
    if (!semantic.data || !projectId) return [];
    const flat = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);
    const items = [
      ...semantic.data.repos.slice(0, 5).map((h) => ({
        id: `repo-${h.sourceId}-${h.chunkIndex}`,
        kind: "code" as const,
        title: h.filePath,
        meta: flat(h.snippet, 80),
        score: h.score,
        href: `/projects/${projectId}?tab=search`,
        icon: FileCode2,
      })),
      ...semantic.data.projectData.slice(0, 4).map((h) => ({
        id: `data-${h.sourceId}-${h.chunkIndex}`,
        kind: h.sourceType === "feature" ? ("feature" as const) : ("document" as const),
        title: h.heading ?? h.filePath,
        meta: flat(h.snippet, 80),
        score: h.score,
        href: `/projects/${projectId}?tab=${h.sourceType === "feature" ? "features" : "definition"}`,
        icon: h.sourceType === "feature" ? ListTodo : FileText,
      })),
      ...semantic.data.conversations.slice(0, 3).map((h) => ({
        id: `conv-${h.sourceId}-${h.chunkIndex}`,
        kind: "chat" as const,
        title: flat(h.snippet, 70),
        meta: t("paletteIndexedConversation"),
        score: h.score,
        href: `/projects/${projectId}?tab=search`,
        icon: MessageSquareCode,
      })),
    ];
    return items.sort((a, b) => b.score - a.score).slice(0, 8);
  }, [semantic.data, projectId, t]);

  const chatHits = debouncedQuery.length >= 2 ? (chats.data ?? []) : [];
  const searching = chats.isFetching || semantic.isFetching;

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("headerSearchTitle")}
      description={t("paletteDescription")}
      className="sm:max-w-2xl"
    >
      {/* Values carry ids (unique, but noise to a fuzzy match): score what
          the row shows and is known by — its keywords. */}
      <Command filter={(value, search, keywords) => defaultFilter(keywords?.length ? keywords.join(" ") : value, search)}>
        <CommandInput
          placeholder={
            page === "theme" ? t("paletteThemePlaceholder") : page === "language" ? t("paletteLanguagePlaceholder") : t("palettePlaceholder")
          }
          value={query}
          onValueChange={setQuery}
          onKeyDown={(e) => {
            // Backspace on an empty field goes back from a page, as Esc would close it.
            if (page && e.key === "Backspace" && !query) {
              e.preventDefault();
              setPage(null);
            }
          }}
        />
        <CommandList className="max-h-[28rem]">
          {(page || (chatHits.length === 0 && semanticItems.length === 0)) && (
            <CommandEmpty>{!page && searching ? t("paletteSearching") : t("paletteNoResults")}</CommandEmpty>
          )}

          {page ? (
            <QuickActions page={page} setPage={openPage} searching={false} close={close} />
          ) : (
            <>
            {onNewBot && (
              <CommandGroup heading={t("paletteActions")}>
                <CommandItem value="new bot" keywords={["new bot", "create", "hire", "nuevo"]} onSelect={() => { close(); onNewBot(); }}>
                  <Plus className="h-3.5 w-3.5" />
                  {t("paletteNewBot")}
                </CommandItem>
              </CommandGroup>
            )}

            <QuickActions page={null} setPage={openPage} searching={query.trim().length > 0} close={close} />

            {teammates.length > 0 && (
              <CommandGroup heading={t("navBots")}>
                {teammates.map((b) => (
                  <CommandItem
                    key={b.id}
                    value={`bot ${b.id}`}
                    keywords={[b.name, b.role ?? ""]}
                    onSelect={() => openBot(b.id)}
                  >
                    <BotAvatar shape={b.shape} color={b.color} size={18} className="shrink-0" />
                    <span className="truncate">{b.name}</span>
                    {b.role && (
                      <span data-slot="command-shortcut" className="ml-auto max-w-[45%] truncate text-[11px] text-muted-foreground">{b.role}</span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {projectRows.length > 0 && (
              <CommandGroup heading={t("paletteProjects")}>
                {projectRows.map(({ project: p, chat }) => (
                  <CommandItem
                    key={p.id}
                    value={`project ${p.id}`}
                    keywords={[p.name, "project"]}
                    onSelect={() => (chat ? openBot(chat.id) : go(`/projects/${p.id}`))}
                  >
                    {chat ? (
                      <BotAvatar shape={chat.shape} color={chat.color} size={18} className="shrink-0" />
                    ) : (
                      <FolderKanban className="h-3.5 w-3.5" />
                    )}
                    <span className="truncate">{p.name}</span>
                    <span data-slot="command-shortcut" className="ml-auto font-mono text-[10px] text-muted-foreground">
                      {chat ? t("paletteChat") : t("paletteDashboard")}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {(workspaces.data?.workspaces.length ?? 0) > 1 && (
              <CommandGroup heading={t("paletteWorkspaces")}>
                {workspaces.data!.workspaces.map((w) => {
                  const active = w.id === workspaces.data!.activeId;
                  return (
                    <CommandItem
                      key={w.id}
                      value={`workspace ${w.id}`}
                      keywords={[w.name, "workspace", "switch"]}
                      onSelect={() => {
                        if (active) close();
                        else void switchWorkspace(w.id);
                      }}
                    >
                      {w.logo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={w.logo} alt="" className="h-3.5 w-3.5 rounded-sm object-cover" />
                      ) : (
                        <span className="flex h-3.5 w-3.5 items-center justify-center text-[10px]">
                          {w.icon ?? w.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      {w.name}
                      <span data-slot="command-shortcut" className="ml-auto font-mono text-[10px] text-muted-foreground">
                        {active ? t("paletteCurrent") : t("paletteProjectCount", { count: w.projectCount })}
                      </span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}

            <CommandGroup heading={tc("settings")}>
              <CommandItem value="settings" keywords={["all settings", "preferences", "configuración", "ajustes"]} onSelect={() => openSettings("")}>
                <Settings className="h-3.5 w-3.5" />
                {t("paletteAllSettings")}
              </CommandItem>
              {sections.map((s) => (
                <CommandItem
                  key={s.id}
                  value={`settings ${s.id}`}
                  keywords={[s.label, s.group, s.description]}
                  onSelect={() => openSettings(s.id)}
                >
                  <s.icon className="h-3.5 w-3.5" />
                  <span className="truncate">{s.label}</span>
                  <span data-slot="command-shortcut" className="ml-auto text-[10px] text-muted-foreground">{s.group}</span>
                </CommandItem>
              ))}
            </CommandGroup>

            {/* Server results: already matched, so never filtered out again. */}
            {chatHits.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading={t("paletteInConversations")} forceMount>
                  {chatHits.map((h) => (
                    <CommandItem key={h.runId} value={`chat ${h.runId}`} forceMount onSelect={() => openBot(h.botId)}>
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs">{h.snippet}</div>
                        <div className="truncate text-[10px] text-muted-foreground">
                          {h.from === "you" ? t("paletteYouTo", { bot: h.botName }) : h.botName}
                        </div>
                      </div>
                      <span data-slot="command-shortcut" className="shrink-0 font-mono text-[10px] text-muted-foreground">{when(h.at, t.locale)}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}

            {semanticItems.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading={t("paletteInIndex")} forceMount>
                  {semanticItems.map((item) => (
                    <CommandItem key={item.id} value={item.id} forceMount onSelect={() => go(item.href)}>
                      <item.icon className="h-3.5 w-3.5 text-primary" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs">{item.title}</div>
                        <div className="truncate text-[10px] text-muted-foreground">{item.meta}</div>
                      </div>
                      <span data-slot="command-shortcut" className="font-mono text-[10px] text-muted-foreground">{t(KIND_LABEL[item.kind])}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
            </>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
