"use client";

import { useSyncExternalStore } from "react";
import {
  Check,
  Columns3,
  Languages,
  Maximize2,
  Minus,
  Monitor,
  Moon,
  Palette,
  Plus,
  Sun,
  ZoomIn,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useCanZoom, useZoom } from "@/components/layout/zoom-control";
import {
  DARK_THEMES,
  darkThemeStore,
  LIGHT_THEMES,
  layoutWidthStore,
  lightThemeStore,
  pickDarkTheme,
  pickLightTheme,
  themeStore,
  zoomStore,
  ZOOM_STEPS,
  type DarkTheme,
  type LayoutWidth,
  type LightTheme,
  type Theme,
  type ThemeSwatch,
} from "@/lib/appearance";
import type { Key } from "@/i18n/translate";
import { LOCALES, LOCALE_NAMES, type Locale } from "@/i18n/locale";
import { useLocale, useSetLocale, useT } from "@/i18n/provider";

/** A row of mutually exclusive cards — the same shape as the other pickers. */
function Choice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; title: string; desc: string; icon: typeof Columns3 }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className={`grid gap-2 ${options.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
      {options.map((o) => {
        const selected = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={selected}
            className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
              selected
                ? "border-primary/60 bg-primary/10"
                : "border-border/60 bg-muted/20 hover:border-border"
            }`}
          >
            <o.icon
              className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-primary" : "text-muted-foreground"}`}
            />
            <span className="min-w-0">
              <span className="block text-xs font-medium">{o.title}</span>
              <span className="block text-[11px] text-muted-foreground">{o.desc}</span>
            </span>
            {selected && <Check className="ml-auto h-4 w-4 shrink-0 text-primary" />}
          </button>
        );
      })}
    </div>
  );
}

/** Each palette's name, shared with the ⌘K palette. */
export const THEME_NAME_KEY: Record<DarkTheme | LightTheme, Key<"settings">> = {
  nexus: "themeNameNexus",
  midnight: "themeNameMidnight",
  dim: "themeNameDim",
  forest: "themeNameForest",
  ember: "themeNameEmber",
  black: "themeNameBlack",
  paper: "themeNamePaper",
  mist: "themeNameMist",
  sage: "themeNameSage",
  lilac: "themeNameLilac",
};

/** A palette drawn small: its surface, a card on it, a line of text and its accent. */
export function ThemePreview({ swatch, className = "" }: { swatch: ThemeSwatch; className?: string }) {
  return (
    <span
      aria-hidden
      className={`relative block overflow-hidden rounded-md border border-border/60 ${className}`}
      style={{ background: swatch.background }}
    >
      <span className="absolute inset-x-2 top-2 bottom-0 rounded-t-sm" style={{ background: swatch.card }}>
        <span className="absolute top-2 left-2 h-1 w-1/2 rounded-full opacity-80" style={{ background: swatch.foreground }} />
        <span className="absolute top-4 left-2 h-1 w-1/3 rounded-full opacity-40" style={{ background: swatch.foreground }} />
        <span className="absolute right-2 bottom-2 h-2.5 w-6 rounded-full" style={{ background: swatch.accent }} />
      </span>
    </span>
  );
}

function Swatches<T extends string>({
  label,
  themes,
  value,
  onPick,
}: {
  label: string;
  themes: Record<T, ThemeSwatch>;
  value: T;
  onPick: (id: T) => void;
}) {
  const t = useT("settings");
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium">{label}</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {(Object.keys(themes) as T[]).map((id) => {
          const selected = id === value;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onPick(id)}
              aria-pressed={selected}
              className={`rounded-lg border p-1.5 text-left transition-colors ${
                selected ? "border-primary/60 bg-primary/10" : "border-border/60 hover:border-border"
              }`}
            >
              <ThemePreview swatch={themes[id]} className="h-12" />
              <span className="mt-1.5 flex items-center gap-1 px-0.5 text-[11px]">
                {t(THEME_NAME_KEY[id as DarkTheme | LightTheme])}
                {selected && <Check className="ml-auto h-3 w-3 text-primary" />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Width, zoom and theme. Per viewer (this browser / this app), applied at once. */
export function AppearanceSection() {
  const width = useSyncExternalStore(
    layoutWidthStore.subscribe,
    layoutWidthStore.get,
    () => "contained" as LayoutWidth,
  );
  const theme = useSyncExternalStore(themeStore.subscribe, themeStore.get, () => "dark" as Theme);
  const darkTheme = useSyncExternalStore(darkThemeStore.subscribe, darkThemeStore.get, () => "nexus" as DarkTheme);
  const lightTheme = useSyncExternalStore(lightThemeStore.subscribe, lightThemeStore.get, () => "nexus" as LightTheme);
  const zoom = useZoom();
  const canZoom = useCanZoom();
  const t = useT("settings");
  const locale = useLocale();
  const setLocale = useSetLocale();

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Languages className="h-5 w-5" />
            {t("languageTitle")}
          </CardTitle>
          <CardDescription>{t("languageDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Choice<Locale>
            value={locale}
            onChange={setLocale}
            options={LOCALES.map((l) => ({
              value: l,
              title: LOCALE_NAMES[l],
              desc: l === "en" ? t("languageEnglishDesc") : t("languageSpanishDesc"),
              icon: Languages,
            }))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Palette className="h-5 w-5" />
            {t("appearanceThemeTitle")}
          </CardTitle>
          <CardDescription>{t("appearanceThemeDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Choice
            value={theme}
            onChange={(next) => themeStore.set(next)}
            options={[
              { value: "dark", title: t("appearanceThemeDark"), desc: t("appearanceThemeDarkDesc"), icon: Moon },
              { value: "light", title: t("appearanceThemeLight"), desc: t("appearanceThemeLightDesc"), icon: Sun },
              { value: "system", title: t("appearanceThemeSystem"), desc: t("appearanceThemeSystemDesc"), icon: Monitor },
            ]}
          />
          <div className="mt-5 space-y-4">
            <Swatches label={t("appearanceDarkPalette")} themes={DARK_THEMES} value={darkTheme} onPick={pickDarkTheme} />
            <Swatches label={t("appearanceLightPalette")} themes={LIGHT_THEMES} value={lightTheme} onPick={pickLightTheme} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ZoomIn className="h-5 w-5" />
            {t("appearanceZoomTitle")}
          </CardTitle>
          <CardDescription>
            {canZoom ? t("appearanceZoomApp") : t("appearanceZoomBrowser")}
          </CardDescription>
        </CardHeader>
        {canZoom && (
        <CardContent className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => zoomStore.step("out")}
            disabled={zoom <= ZOOM_STEPS[0]}
            aria-label={t("appearanceZoomOut")}
          >
            <Minus className="h-3.5 w-3.5" />
          </Button>
          <span className="min-w-[3.5rem] text-center font-mono text-sm">{Math.round(zoom * 100)}%</span>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => zoomStore.step("in")}
            disabled={zoom >= ZOOM_STEPS.at(-1)!}
            aria-label={t("appearanceZoomIn")}
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <div className="ml-2 flex flex-wrap gap-1">
            {[0.9, 1, 1.1, 1.25].map((z) => (
              <Button
                key={z}
                variant={Math.abs(zoom - z) < 1e-6 ? "secondary" : "ghost"}
                size="sm"
                className="font-mono text-xs"
                onClick={() => zoomStore.set(z)}
              >
                {Math.round(z * 100)}%
              </Button>
            ))}
          </div>
        </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Columns3 className="h-5 w-5" />
            {t("appearanceWidthTitle")}
          </CardTitle>
          <CardDescription>{t("appearanceWidthDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Choice
            value={width}
            onChange={(w) => layoutWidthStore.set(w)}
            options={[
              {
                value: "contained",
                title: t("appearanceWidthContained"),
                desc: t("appearanceWidthContainedDesc"),
                icon: Columns3,
              },
              {
                value: "full",
                title: t("appearanceWidthFull"),
                desc: t("appearanceWidthFullDesc"),
                icon: Maximize2,
              },
            ]}
          />
        </CardContent>
      </Card>

      <p className="text-[11px] text-muted-foreground">{t("appearanceRemembered")}</p>
    </div>
  );
}
