/**
 * A project chat's side panel as you left it: whether it was open or expanded,
 * its tabs and which one was in front. The panel unmounts whenever you go to
 * another bot or view; this brings it back the same, and its terminals'
 * session ids reattach them to the shells that kept running meanwhile
 * (packages/terminal sessions.ts). Kept for the app's session (sessionStorage):
 * a reload keeps it, a fresh launch, whose shells are gone, starts clean.
 */

import { isPaneNode, type PaneNode } from "@/lib/panel-panes";

export type PanelTab = {
  id: string;
  kind: string;
  n: number;
  cwd?: string;
  local?: boolean;
  command?: string;
  title?: string;
  /** A terminal's shell on the terminal server, reattached when the tab comes back. */
  session?: string;
  /** A file opened apart from the Files surface: where it is. */
  file?: { source: "local" | "sandbox"; sandboxId?: string; root: string; path: string };
  /** A terminal split into panes (panel-panes.ts); absent while it is one. */
  panes?: PaneNode;
  activePane?: string;
};

export type PanelMemory = {
  open: boolean;
  expanded: boolean;
  tabs: PanelTab[];
  active: string | null;
};

const KEY = "nexux:project-panels";
/** Older projects drop off past this many, so the store stays small. */
const MAX_PROJECTS = 30;

type Store = Record<string, PanelMemory & { at: number }>;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function readStore(s: Storage | null): Store {
  try {
    const raw = s?.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

/** Only well-formed tabs come back: the store is the browser's, not ours to trust blindly. */
function cleanMemory(m: Partial<PanelMemory> | undefined): PanelMemory | null {
  if (!m || typeof m !== "object") return null;
  const tabs = Array.isArray(m.tabs)
    ? m.tabs
        .filter((t): t is PanelTab => !!t && typeof t.id === "string" && typeof t.kind === "string" && typeof t.n === "number")
        // A broken pane tree loses its splits, not the tab: it comes back as one terminal.
        .map((t) => (t.panes === undefined || isPaneNode(t.panes) ? t : { ...t, panes: undefined, activePane: undefined }))
    : [];
  const active = typeof m.active === "string" && tabs.some((t) => t.id === m.active) ? m.active : (tabs.at(-1)?.id ?? null);
  return { open: m.open === true, expanded: m.expanded === true, tabs, active };
}

export function readPanelMemory(projectId: string, s: Storage | null = storage()): PanelMemory | null {
  return cleanMemory(readStore(s)[projectId]);
}

/** Merges `patch` into the project's memory. */
export function writePanelMemory(projectId: string, patch: Partial<PanelMemory>, s: Storage | null = storage(), now = Date.now()) {
  if (!s) return;
  const store = readStore(s);
  const prev = cleanMemory(store[projectId]) ?? { open: false, expanded: false, tabs: [], active: null };
  store[projectId] = { ...prev, ...patch, at: now };
  const keep = Object.entries(store)
    .sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0))
    .slice(0, MAX_PROJECTS);
  try {
    s.setItem(KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    // Full or blocked: the panel just starts fresh next time.
  }
}

/** A new terminal's session id: unguessable, and the shape the server accepts. */
export function newSessionId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}
