// The integrated browser's choices, kept on this machine (D-142): what a link
// does, and which profile the Preview panel browses with. All of it optional —
// the defaults are what Nexus always did (links open in the system browser, the
// panel uses the app's own cookie store).

const KEY = "nexux:browser-prefs";

/** The app's own store: what Preview always used. */
export const DEFAULT_PROFILE = "";
/** A store that lives only as long as its window. */
export const INCOGNITO = "incognito";

export type LinkTarget = "system" | "ask" | "integrated";

export type BrowserPrefs = {
  /** What a click on a link out of Nexus does. */
  links: LinkTarget;
  /** Profile names the user made (never `incognito` or empty). */
  profiles: string[];
  /** The one the panel browses with: "" (default), "incognito" or a name in `profiles`. */
  profile: string;
};

const DEFAULTS: BrowserPrefs = { links: "system", profiles: [], profile: DEFAULT_PROFILE };

/** A profile name as the shell takes it: short, plain, not a reserved word. Pure. */
export function cleanProfileName(raw: string): string | null {
  const name = raw
    .trim()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .slice(0, 40)
    .trim();
  if (!name || name.toLowerCase() === INCOGNITO) return null;
  return name;
}

/** Whatever was stored, made into prefs that hold together. Pure. */
export function parsePrefs(raw: string | null): BrowserPrefs {
  let o: Partial<BrowserPrefs> = {};
  try {
    o = raw ? (JSON.parse(raw) as Partial<BrowserPrefs>) : {};
  } catch {
    o = {};
  }
  const links: LinkTarget = o.links === "ask" || o.links === "integrated" ? o.links : "system";
  const profiles = Array.isArray(o.profiles)
    ? [...new Set(o.profiles.map((p) => (typeof p === "string" ? cleanProfileName(p) : null)).filter((p): p is string => !!p))]
    : [];
  const profile =
    o.profile === INCOGNITO || (typeof o.profile === "string" && profiles.includes(o.profile)) ? o.profile : DEFAULT_PROFILE;
  return { ...DEFAULTS, links, profiles, profile };
}

let cache: { raw: string | null; incognito: boolean; value: BrowserPrefs } | null = null;
/**
 * Incognito is for this run of the app only: it is never written down, so the
 * next launch never starts inside it without anyone noticing.
 */
let incognito = false;
const listeners = new Set<() => void>();

function read(): BrowserPrefs {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // No storage: the defaults, for this session.
  }
  // The same object while nothing changed: useSyncExternalStore needs it.
  if (!cache || cache.raw !== raw || cache.incognito !== incognito) {
    const stored = parsePrefs(raw);
    cache = { raw, incognito, value: incognito ? { ...stored, profile: INCOGNITO } : stored };
  }
  return cache.value;
}

export const browserPrefs = {
  get: read,
  getServerSnapshot: (): BrowserPrefs => DEFAULTS,
  set(patch: Partial<BrowserPrefs>) {
    const merged = { ...read(), ...patch };
    incognito = merged.profile === INCOGNITO;
    // What is written never says incognito: the profile before it stays.
    let before: BrowserPrefs;
    try {
      before = parsePrefs(localStorage.getItem(KEY));
    } catch {
      before = DEFAULTS;
    }
    const next = parsePrefs(JSON.stringify(incognito ? { ...merged, profile: before.profile } : merged));
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Not remembered past this session.
    }
    listeners.forEach((l) => l());
  },
  subscribe(onChange: () => void) {
    listeners.add(onChange);
    const onStorage = (e: StorageEvent) => e.key === KEY && onChange();
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(onChange);
      window.removeEventListener("storage", onStorage);
    };
  },
};

/** Make a profile (if the name is usable) and switch to it. */
export function addProfile(raw: string): string | null {
  const name = cleanProfileName(raw);
  if (!name) return null;
  const { profiles } = read();
  browserPrefs.set({ profiles: profiles.includes(name) ? profiles : [...profiles, name], profile: name });
  return name;
}

/** Forget a profile's name (its cookies stay in the shell's store, unreachable by name until re-made). */
export function removeProfile(name: string) {
  const { profiles, profile } = read();
  browserPrefs.set({ profiles: profiles.filter((p) => p !== name), profile: profile === name ? DEFAULT_PROFILE : profile });
}
