// ⌘P in a project's chat: find a file by a few of its letters, the way an
// editor's quick open does. Pure, so the ranking is tested without a page.

export type FileHit = {
  repo: string;
  path: string;
  score: number;
  /** Indexes into `path` that matched, for highlighting. */
  positions: number[];
};

const BOUNDARY = /[/\\._\-\s]/;

/** Whether `i` starts a word in `s`: after a separator, or a capital after a small letter. */
function startsWord(s: string, i: number): boolean {
  if (i === 0) return true;
  const prev = s[i - 1]!;
  const cur = s[i]!;
  return BOUNDARY.test(prev) || (prev === prev.toLowerCase() && cur !== cur.toLowerCase());
}

/** Whether query[qi..] still appears, in order, in lower[from..]. */
function fits(lower: string, query: string, qi: number, from: number): boolean {
  let at = from;
  for (let k = qi; k < query.length; k++) {
    const i = lower.indexOf(query[k]!, at);
    if (i < 0) return false;
    at = i + 1;
  }
  return true;
}

/**
 * The query's letters, in order, in `text` from `from` on: the positions and a
 * score, or null when they are not all there. Each letter takes the next
 * place it can, but a word start just ahead wins over a letter mid-word.
 */
function matchFrom(text: string, query: string, from: number): { positions: number[]; score: number } | null {
  const lower = text.toLowerCase();
  const positions: number[] = [];
  let score = 0;
  let at = from;
  for (let qi = 0; qi < query.length; qi++) {
    const ch = query[qi]!;
    let i = lower.indexOf(ch, at);
    if (i < 0) return null;
    // Prefer a word start a little further on (`bv` → Bots-View, not boTs-View).
    if (!startsWord(text, i) && positions.at(-1) !== i - 1) {
      for (let j = i + 1; j < lower.length && j < i + 24; j++) {
        if (lower[j] === ch && startsWord(text, j) && fits(lower, query, qi + 1, j + 1)) {
          i = j;
          break;
        }
      }
    }
    const prev = positions.at(-1);
    score += 1;
    if (prev !== undefined && prev === i - 1) score += 5;
    if (startsWord(text, i)) score += 8;
    if (prev !== undefined) score -= Math.min(i - prev - 1, 10) * 0.2;
    positions.push(i);
    at = i + 1;
  }
  return { positions, score };
}

/** How well `query` names `path`: higher is better; null when it does not. */
export function scorePath(path: string, rawQuery: string): { score: number; positions: number[] } | null {
  const query = rawQuery.toLowerCase().replace(/\s+/g, "");
  if (!query) return { score: 0, positions: [] };
  const slash = path.lastIndexOf("/");
  const baseStart = slash + 1;
  const base = path.slice(baseStart).toLowerCase();
  // All of it in the file's own name counts most.
  const inBase = matchFrom(path, query, baseStart);
  if (inBase) {
    let score = inBase.score + 20;
    if (base.startsWith(query)) score += 15;
    if (base === query || base.replace(/\.[^.]+$/, "") === query) score += 30;
    return { score: score - path.length * 0.01, positions: inBase.positions };
  }
  const anywhere = matchFrom(path, query, 0);
  if (!anywhere) return null;
  // The end of the query should land in the name, not only in its folders.
  const last = anywhere.positions.at(-1)!;
  return { score: anywhere.score + (last >= baseStart ? 5 : 0) - path.length * 0.01, positions: anywhere.positions };
}

/** The best `max` files for `query`, across repositories. */
export function rankFiles(
  repos: { repo: string; files: string[] }[],
  query: string,
  max = 50,
): FileHit[] {
  const hits: FileHit[] = [];
  for (const { repo, files } of repos) {
    for (const path of files) {
      const m = scorePath(path, query);
      if (m) hits.push({ repo, path, score: m.score, positions: m.positions });
    }
  }
  return hits
    .sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, max);
}

/** What ⌘P was asked for: files, or commands after a `>`. */
export function parseQuickQuery(raw: string): { mode: "files" | "commands"; query: string } {
  return raw.startsWith(">") ? { mode: "commands", query: raw.slice(1).trim() } : { mode: "files", query: raw.trim() };
}

export type RecentFile = { repo: string; path: string };
const RECENT_MAX = 20;

/** The recent list with `f` first, once. Pure. */
export function pushRecent(list: RecentFile[], f: RecentFile): RecentFile[] {
  return [f, ...list.filter((r) => r.repo !== f.repo || r.path !== f.path)].slice(0, RECENT_MAX);
}

export const recentKey = (projectId: string) => `nexux:quick-open-recent:${projectId}`;
