// Pre-releases: a build published for testing that no install is offered by
// itself. A `vX.Y.Z-rc.N` tag makes release-native.yml publish a GitHub
// prerelease; `releases/latest`, the statusbar badge, the auto-updater and the
// Homebrew cask all ignore those. The only way to one is About → Pre-releases,
// where a person chooses to download it.

import { isNewer, isPrerelease } from "@/lib/semver";

export type GhAsset = { name: string; browser_download_url: string; size: number };
export type GhRelease = {
  tag_name: string;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  body?: string | null;
  assets?: GhAsset[];
};

export type PrereleaseAsset = { name: string; url: string; size: number; recommended: boolean };

export type PrereleaseStatus = {
  /** This install's version. */
  current: string;
  /** A pre-release newer than both this install and the newest stable one, or null. */
  prerelease: null | {
    version: string;
    tag: string;
    url: string;
    publishedAt: string | null;
    notes: string;
    assets: PrereleaseAsset[];
  };
};

/** The updater's own archives and signatures are not something a person downloads. */
const downloadable = (name: string) => !/\.(tar\.gz|sig|json)$/i.test(name) && !/^latest/i.test(name);

/** Does this installer file fit the machine Nexus runs on? */
export function fitsPlatform(name: string, platform: string, arch: string): boolean {
  const n = name.toLowerCase();
  const arm = /aarch64|arm64/.test(n);
  const x64 = /x64|x86_64|amd64/.test(n);
  if (platform === "darwin") return n.endsWith(".dmg") && (arch === "arm64" ? arm : x64 || !arm);
  if (platform === "win32") return /-setup\.exe$/.test(n) || n.endsWith(".msi");
  if (platform === "linux") return n.endsWith(".appimage") && (arch === "arm64" ? arm : !arm);
  return false;
}

/**
 * The pre-release worth offering: the newest published one, and only when it is
 * ahead of this install and of the newest stable release (a `-rc.1` whose final
 * version is already out is history, not something to test).
 */
export function pickPrerelease(
  releases: GhRelease[],
  current: string,
  platform: string,
  arch: string,
): PrereleaseStatus["prerelease"] {
  const live = releases.filter((r) => !r.draft);
  const stable = live.filter((r) => !r.prerelease && !isPrerelease(r.tag_name));
  const pres = live.filter((r) => r.prerelease || isPrerelease(r.tag_name));
  const newest = (rs: GhRelease[]) => rs.reduce<GhRelease | null>((best, r) => (!best || isNewer(best.tag_name, r.tag_name) ? r : best), null);
  const top = newest(pres);
  if (!top) return null;
  const topStable = newest(stable);
  if (!isNewer(current, top.tag_name)) return null;
  if (topStable && !isNewer(topStable.tag_name, top.tag_name)) return null;
  const assets = (top.assets ?? [])
    .filter((a) => downloadable(a.name))
    .map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size, recommended: fitsPlatform(a.name, platform, arch) }))
    .sort((a, b) => Number(b.recommended) - Number(a.recommended) || a.name.localeCompare(b.name));
  return {
    version: top.tag_name.replace(/^v/, ""),
    tag: top.tag_name,
    url: top.html_url,
    publishedAt: top.published_at,
    notes: (top.body ?? "").slice(0, 1500),
    assets,
  };
}
