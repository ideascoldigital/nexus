/**
 * Per-viewer appearance: page width, zoom and theme.
 *
 * A matter of screen and taste rather than of the workspace, so each lives in
 * localStorage (like the sidebar's collapsed state):
 *
 * - width → `data-layout="full"` on <html>, which drives `--page-max-width`
 *   (globals.css).
 * - theme → the `dark` class on <html>; "system" follows the OS and keeps
 *   following it.
 * - palette → which dark and which light theme: `data-dark-theme` /
 *   `data-light-theme` on <html>, picked up by the palette blocks in
 *   globals.css. The mode chooses between the two, so "system" switches
 *   palettes with the OS too.
 * - zoom  → desktop app only: the webview's own zoom, through the shell's
 *   `set_zoom` command. Not CSS `zoom`: the layout is sized in viewport units
 *   (the shell is `h-svh`, dialogs are `max-h-[90vh]`), and those scale with
 *   CSS zoom — at 125% a 90vh dialog is 112% of the window. The webview's zoom
 *   is a browser's zoom, which handles all of that; in a browser, its own
 *   ⌘+ / ⌘− is the control. The View menu's shortcuts call
 *   `window.__nexuxZoom`, so the menu, Settings and the status bar step
 *   through one number.
 *
 * `APPEARANCE_BOOT_SCRIPT` applies width and theme inline in <head>, before
 * first paint, so a stored preference never flashes the defaults on load.
 * Zoom is restored by the bridge, once the page can reach the shell.
 */

export type LayoutWidth = "contained" | "full";
export type Theme = "dark" | "light" | "system";

export const LAYOUT_WIDTH_KEY = "nexux:layout-width";
export const ZOOM_KEY = "nexux:zoom";
export const THEME_KEY = "nexux:theme";
export const DARK_THEME_KEY = "nexux:theme-dark";
export const LIGHT_THEME_KEY = "nexux:theme-light";

/** What a palette looks like in its picker, and the color its CSS block opens with. */
export type ThemeSwatch = { background: string; card: string; foreground: string; accent: string };

// The swatches repeat the first colors of each block in globals.css
// (appearance.test.ts keeps them in step); "nexus" is the designed default and
// has no block of its own.
export const DARK_THEMES = {
  nexus: { background: "oklch(0.175 0 0)", card: "oklch(0.235 0 0)", foreground: "oklch(0.96 0 0)", accent: "oklch(0.93 0 0)" },
  midnight: { background: "oklch(0.165 0.03 262)", card: "oklch(0.21 0.03 262)", foreground: "oklch(0.95 0.009 262)", accent: "oklch(0.72 0.14 250)" },
  dim: { background: "oklch(0.25 0.008 265)", card: "oklch(0.295 0.008 265)", foreground: "oklch(0.95 0.0024 265)", accent: "oklch(0.8 0.09 285)" },
  forest: { background: "oklch(0.17 0.022 165)", card: "oklch(0.215 0.022 165)", foreground: "oklch(0.95 0.0066 165)", accent: "oklch(0.76 0.13 158)" },
  ember: { background: "oklch(0.17 0.014 55)", card: "oklch(0.215 0.014 55)", foreground: "oklch(0.95 0.0042 55)", accent: "oklch(0.8 0.13 65)" },
  black: { background: "oklch(0.08 0 0)", card: "oklch(0.125 0 0)", foreground: "oklch(0.95 0 0)", accent: "oklch(0.95 0 0)" },
} satisfies Record<string, ThemeSwatch>;

export const LIGHT_THEMES = {
  nexus: { background: "oklch(1 0 0)", card: "oklch(0.97 0 0)", foreground: "oklch(0.145 0 0)", accent: "oklch(0.205 0 0)" },
  paper: { background: "oklch(0.975 0.014 85)", card: "oklch(0.99 0.007 85)", foreground: "oklch(0.2 0.021 85)", accent: "oklch(0.55 0.13 45)" },
  mist: { background: "oklch(0.975 0.008 240)", card: "oklch(0.99 0.004 240)", foreground: "oklch(0.2 0.012 240)", accent: "oklch(0.52 0.15 255)" },
  sage: { background: "oklch(0.975 0.013 150)", card: "oklch(0.99 0.0065 150)", foreground: "oklch(0.2 0.0195 150)", accent: "oklch(0.5 0.11 155)" },
  lilac: { background: "oklch(0.975 0.012 305)", card: "oklch(0.99 0.006 305)", foreground: "oklch(0.2 0.018 305)", accent: "oklch(0.52 0.17 300)" },
} satisfies Record<string, ThemeSwatch>;

export type DarkTheme = keyof typeof DARK_THEMES;
export type LightTheme = keyof typeof LIGHT_THEMES;

/**
 * The steps ⌘+ / ⌘− walk through, as a browser's own zoom does. 50%–200%:
 * the shell clamps to the same ends (`ZOOM_MIN` / `ZOOM_MAX` in lib.rs).
 */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** A stored zoom, or 1 when it is missing or nonsense. */
export function parseZoom(raw: string | null): number {
  const z = Number(raw);
  return Number.isFinite(z) && z >= ZOOM_STEPS[0] && z <= ZOOM_STEPS.at(-1)! ? z : 1;
}

/** The next step from `current` in `dir`; "reset" is 1. */
export function stepZoom(current: number, dir: "in" | "out" | "reset"): number {
  if (dir === "reset") return 1;
  if (dir === "in") return ZOOM_STEPS.find((s) => s > current + 1e-6) ?? ZOOM_STEPS.at(-1)!;
  return [...ZOOM_STEPS].reverse().find((s) => s < current - 1e-6) ?? ZOOM_STEPS[0];
}

export function resolveTheme(theme: Theme, prefersDark: boolean): "dark" | "light" {
  return theme === "system" ? (prefersDark ? "dark" : "light") : theme;
}

/**
 * Runs verbatim in <head>. Mirrors the apply functions below; kept as a string
 * because it is injected, and wrapped in try because storage can be
 * unavailable (private windows).
 */
export const APPEARANCE_BOOT_SCRIPT = `try{var d=document.documentElement,s=localStorage;
if(s.getItem(${JSON.stringify(LAYOUT_WIDTH_KEY)})==="full")d.dataset.layout="full";
var t=s.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||(t==="system"&&!matchMedia("(prefers-color-scheme: dark)").matches))d.classList.remove("dark");
var dt=s.getItem(${JSON.stringify(DARK_THEME_KEY)});if(dt&&dt!=="nexus")d.dataset.darkTheme=dt;
var lt=s.getItem(${JSON.stringify(LIGHT_THEME_KEY)});if(lt&&lt!=="nexus")d.dataset.lightTheme=lt;
}catch(e){}`;

// --- the desktop shell ---------------------------------------------------------

type TauriInternals = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

/**
 * The desktop shell's IPC, when this page runs inside it. Tauri injects it
 * into every page of its webview; a capability scoped to the sidecar's origin
 * is what lets this page call `set_zoom`, and nothing else.
 */
function shell(): TauriInternals | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__ ?? null;
}

/** Whether zoom is ours to set — true inside the desktop app. */
export function canZoom(): boolean {
  return shell() !== null;
}

function applyZoom(level: number) {
  // A refusal here leaves Settings showing a zoom the window never got, so say
  // why: the shell's capability no longer matches this page's origin (D-117).
  void shell()
    ?.invoke("set_zoom", { level })
    .catch((e) => console.warn("[nexux] the desktop shell refused set_zoom:", e));
}

// --- stores -------------------------------------------------------------------

/** A localStorage value as a React external store, applied on set. */
function persisted<T>(key: string, read: (raw: string | null) => T, apply: (v: T) => void) {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  return {
    subscribe(onChange: () => void) {
      listeners.add(onChange);
      // Another tab changed it: apply here too, then re-render.
      const onStorage = (e: StorageEvent) => {
        if (e.key !== key) return;
        apply(read(e.newValue));
        onChange();
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(onChange);
        window.removeEventListener("storage", onStorage);
      };
    },
    get(): T {
      try {
        return read(localStorage.getItem(key));
      } catch {
        return read(null);
      }
    },
    set(value: T) {
      try {
        localStorage.setItem(key, String(value));
      } catch {
        // Still apply it for this session.
      }
      apply(value);
      notify();
    },
  };
}

export const layoutWidthStore = persisted<LayoutWidth>(
  LAYOUT_WIDTH_KEY,
  (raw) => (raw === "full" ? "full" : "contained"),
  (width) => {
    if (width === "full") document.documentElement.dataset.layout = "full";
    else delete document.documentElement.dataset.layout;
  },
);

export const zoomStore = Object.assign(persisted<number>(ZOOM_KEY, parseZoom, applyZoom), {
  step(dir: "in" | "out" | "reset") {
    zoomStore.set(stepZoom(zoomStore.get(), dir));
  },
});

function applyTheme(theme: Theme) {
  const dark = resolveTheme(theme, matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark === "dark");
}

export const themeStore = persisted<Theme>(
  THEME_KEY,
  (raw) => (raw === "light" || raw === "system" ? raw : "dark"),
  applyTheme,
);

function palette<T extends string>(key: string, themes: Record<T, ThemeSwatch>, attr: "darkTheme" | "lightTheme") {
  return persisted<T>(
    key,
    (raw) => (raw && raw in themes ? (raw as T) : ("nexus" as T)),
    (id) => {
      if (id === "nexus") delete document.documentElement.dataset[attr];
      else document.documentElement.dataset[attr] = id;
    },
  );
}

export const darkThemeStore = palette<DarkTheme>(DARK_THEME_KEY, DARK_THEMES, "darkTheme");
export const lightThemeStore = palette<LightTheme>(LIGHT_THEME_KEY, LIGHT_THEMES, "lightTheme");

/**
 * Picking a dark palette while the mode is set to light would change nothing
 * on screen, so it brings the dark mode along. "system" is left alone: the
 * OS decides, and the palette waits for it.
 */
export function pickDarkTheme(id: DarkTheme) {
  darkThemeStore.set(id);
  if (themeStore.get() === "light") themeStore.set("dark");
}

export function pickLightTheme(id: LightTheme) {
  lightThemeStore.set(id);
  if (themeStore.get() === "dark") themeStore.set("light");
}

/**
 * Wiring that lives for the whole page: the desktop menu's zoom hook,
 * restoring the stored zoom (the webview starts every launch at 100%), and
 * following the OS when the theme is "system". Returns a cleanup.
 */
export function installAppearanceBridge(): () => void {
  const w = window as unknown as { __nexuxZoom?: (dir: "in" | "out" | "reset") => void };
  w.__nexuxZoom = (dir) => zoomStore.step(dir);
  const stored = zoomStore.get();
  if (stored !== 1) applyZoom(stored);

  // ⌘+ / ⌘− / ⌘0 inside the desktop app. The View menu already catches ⌘=
  // and ⌘−, and a key the menu takes never reaches the page — so this only
  // sees what the menu does not: ⌘+ as typed (⌘⇧=), the keypad keys, and
  // Ctrl on other platforms. In a browser, its own zoom owns these keys.
  const onKey = (e: KeyboardEvent) => {
    if (!canZoom() || !(e.metaKey || e.ctrlKey) || e.altKey) return;
    const dir =
      e.key === "+" || e.key === "=" ? "in" : e.key === "-" || e.key === "_" ? "out" : e.key === "0" ? "reset" : null;
    if (!dir) return;
    e.preventDefault();
    zoomStore.step(dir);
  };
  window.addEventListener("keydown", onKey);

  const media = matchMedia("(prefers-color-scheme: dark)");
  const onScheme = () => {
    if (themeStore.get() === "system") applyTheme("system");
  };
  media.addEventListener("change", onScheme);
  return () => {
    delete w.__nexuxZoom;
    window.removeEventListener("keydown", onKey);
    media.removeEventListener("change", onScheme);
  };
}
