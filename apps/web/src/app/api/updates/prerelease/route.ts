/**
 * Is there a pre-release to try? Opt-in: nothing here is installed by itself.
 *
 * `/api/updates` only ever answers about the newest *published stable* release;
 * a pre-release (a `vX.Y.Z-rc.N` tag) is invisible to it, to the auto-updater
 * and to Homebrew. About → Pre-releases calls this one when a person asks, and
 * the answer carries the installers that fit this machine to download by hand.
 */

import { NextResponse } from "next/server";

import { buildVersion } from "@/lib/build-version";
import { githubFetch } from "@/lib/github-token";
import { pickPrerelease, type GhRelease, type PrereleaseStatus } from "@/lib/prerelease";
import { REPO } from "@/lib/repo";

export const dynamic = "force-dynamic";

const CACHE_TTL_MS = 5 * 60 * 1000;
let cache: { at: number; releases: GhRelease[] } | null = null;

async function releases(fresh: boolean): Promise<GhRelease[]> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.releases;
  const res = await githubFetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store",
  });
  if (!res.ok) {
    if (cache) return cache.releases;
    throw new Error(`GitHub releases answered ${res.status}`);
  }
  const list = (await res.json()) as GhRelease[];
  cache = { at: Date.now(), releases: list };
  return list;
}

export async function GET(req: Request) {
  const fresh = new URL(req.url).searchParams.get("fresh") === "1";
  try {
    const current = await buildVersion();
    const body: PrereleaseStatus = {
      current,
      prerelease: pickPrerelease(await releases(fresh), current, process.platform, process.arch),
    };
    return NextResponse.json(body);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
