// What the folder picker suggests while a path is being typed: the folder to
// list is everything up to the last slash, and what follows it narrows the list.

export interface TypedPath {
  /** The folder whose contents are the candidates, as it was typed. */
  dir: string;
  /** The start of the name being written; empty right after a slash. */
  fragment: string;
}

/** `current` is where the picker is, for a name typed with no folder before it. */
export function splitTyped(input: string, current: string): TypedPath {
  const typed = input.trim();
  if (typed === "" || typed === "~") return { dir: typed || current, fragment: "" };
  const cut = typed.lastIndexOf("/");
  if (cut === -1) return { dir: current, fragment: typed };
  return { dir: cut === 0 ? "/" : typed.slice(0, cut), fragment: typed.slice(cut + 1) };
}

/** Names that start with the fragment, then names that only contain it. */
export function matchDirs<T extends { name: string }>(dirs: T[], fragment: string): T[] {
  const want = fragment.toLowerCase();
  if (!want) return dirs;
  const starts: T[] = [];
  const holds: T[] = [];
  for (const dir of dirs) {
    const name = dir.name.toLowerCase();
    if (name.startsWith(want)) starts.push(dir);
    else if (name.includes(want)) holds.push(dir);
  }
  return [...starts, ...holds];
}

/**
 * What Tab writes: the one match whole, or as far as the matches agree.
 * `null` when there is nothing to add to what is typed.
 */
export function completion(matches: { name: string }[], fragment: string): string | null {
  const want = fragment.toLowerCase();
  const names = matches.map((m) => m.name).filter((n) => n.toLowerCase().startsWith(want));
  if (names.length === 0) return matches.length === 1 ? matches[0].name : null;
  let shared = names[0];
  for (const name of names.slice(1)) {
    let i = 0;
    while (i < shared.length && i < name.length && shared[i].toLowerCase() === name[i].toLowerCase()) i++;
    shared = shared.slice(0, i);
  }
  return shared.length > fragment.length || (names.length === 1 && shared !== fragment) ? shared : null;
}

/** A name put back after the folder it was typed in. */
export function joinTyped(dir: string, name: string): string {
  return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
}
