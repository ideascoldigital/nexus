// Version comparison for the update checks.
//
// Three kinds of suffix exist and they must not be confused:
//   - none:            0.5.47            a release.
//   - git describe:    0.5.46-7-gabc1234 seven commits PAST v0.5.46 (an `edge`
//                      image, a dev build). Counts as that release, never behind it.
//   - pre-release:     0.5.47-rc.1       BEFORE 0.5.47, after 0.5.46. This is
//                      what a `vX.Y.Z-rc.N` tag publishes as a GitHub prerelease.

type Parsed = { nums: number[]; pre: (string | number)[] | null };

function parse(v: string): Parsed {
  const clean = v.replace(/^v/, "").split("+")[0] ?? "";
  const dash = clean.indexOf("-");
  const core = dash === -1 ? clean : clean.slice(0, dash);
  const suffix = dash === -1 ? "" : clean.slice(dash + 1);
  const nums = core.split(".").map((n) => parseInt(n, 10) || 0);
  // `<commits>-g<sha>`: past the release, not a pre-release of anything.
  if (!suffix || /^\d+-g[0-9a-f]+/i.test(suffix)) return { nums, pre: null };
  const pre = suffix.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p));
  return { nums, pre };
}

/** A `-rc.N` / `-beta.N` / `-alpha.N` style version (not a git describe). */
export function isPrerelease(v: string): boolean {
  return parse(v).pre !== null;
}

/** semver precedence of two pre-release identifier lists: numbers < words, then in order. */
function comparePre(a: (string | number)[], b: (string | number)[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x - y;
    if (typeof x === "number") return -1;
    if (typeof y === "number") return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** Numeric semver compare, tolerant of a leading v: is `b` newer than `a`? */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (y.nums[i] ?? 0) - (x.nums[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  // Same x.y.z: a release is newer than any pre-release of it.
  if (x.pre && !y.pre) return true;
  if (!x.pre && y.pre) return false;
  if (x.pre && y.pre) return comparePre(x.pre, y.pre) < 0;
  return false;
}
