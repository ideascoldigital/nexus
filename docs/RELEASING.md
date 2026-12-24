# Nexux — Cutting a release

One tag drives everything. You never bump a version by hand: CI runs
[`scripts/set-version.sh`](../scripts/set-version.sh) from the tag before
building, so the tag is the single source of truth and a forgotten local bump
cannot ship a build whose baked-in version disagrees with its release.

There are **two moments that matter**, and only the second one ships:

1. **Pushing the tag** builds everything and leaves the desktop bundles on a
   *draft* release. Nothing reaches a user yet (the container image is the
   exception — see below).
2. **Publishing that draft** is the switch. GitHub's `/releases/latest` starts
   answering with it, and that single fact is what Homebrew and the in-app
   auto-updater both key off.

## The pipeline

```
          git tag v0.3.6 && git push origin main v0.3.6
                              │
         ┌────────────────────┴────────────────────┐
         ▼                                         ▼
 release-native.yml                        release-image.yml
 ─────────────────────                     ────────────────────
 verify: parity tests                      build linux/amd64
 set-version.sh "$TAG"                     push ghcr.io/ideascoldigital/nexus
 build: macOS arm64 │ macOS x64 │ Linux │ Win :0.3.6  :0.3  :latest
 (~30 min, one job per target)                       │
         │                                           ▼
         ▼                                  a Nexus host pulls :latest
 ┌ DRAFT release ──────────────┐            → docs/DEPLOYMENT.md
 │ Nexus_0.3.6_aarch64.dmg     │            (ships at tag push, no
 │ Nexus_0.3.6_x64.dmg (Intel) │             publish step involved)
 │ Nexus_aarch64.app.tar.gz    │
 │ _amd64.AppImage .deb .rpm   │
 │ _x64-setup.exe  _x64.msi    │
 └─────────────────────────────┘
         │
         │   ◀── you press "Publish release"   ← the only manual step
         ▼
 ┌ PUBLISHED release — this is what /releases/latest answers ─────────┐
 └────────┬──────────────────────┬───────────────────────┬────────────┘
          ▼                      ▼                       ▼
   bump-homebrew.yml      installed apps          manual downloads
   (this repo)            lib/auto-update.ts      (the release page)
   repository_dispatch     boot + every 6h
          │                      │
          ▼                      ▼
   ideascoldigital/        downloads, installs,
   homebrew-tap            shows "Restart" (D-93)
   bump workflow:
   sha256 + commit
          │
          ▼
   brew upgrade --cask ideascoldigital/tap/nexus
```

## Doing it

```bash
git checkout main && git pull

# Optional but tidy: bump the manifests locally so dev builds report the
# right number. CI does this from the tag anyway, so skipping it is safe.
scripts/set-version.sh 0.3.6
pnpm --filter @nexux/native test        # native ↔ web parity
git commit -am "release: v0.3.6"

git tag v0.3.6
git push origin main v0.3.6
```

Then:

1. Watch **Release native app** in
   [Actions](https://github.com/ideascoldigital/nexus/actions). Three build
   jobs, ~30 minutes. `fail-fast` is off, so one OS failing still produces the
   others — the draft is created by whichever job finishes first and the rest
   attach to it.
2. Open [Releases](https://github.com/ideascoldigital/nexus/releases), check
   the draft has all seven assets, write the notes, and press **Publish
   release**. Leave "set as a pre-release" unchecked.
3. **Bump Homebrew tap** fires on publish and dispatches to the tap, which
   downloads the new dmg, recomputes its sha256, runs `brew style` +
   `brew audit --online` and commits to the tap's main. A couple of minutes.
4. `brew upgrade --cask ideascoldigital/tap/nexus` now has it; running apps
   pick it up within six hours, or at their next boot.

### Why publishing is a separate, manual step

A draft release is invisible to anonymous HTTP and to `releases/latest`. So a
Homebrew bump fired at the end of the build would fail when it tried to
download the dmg to hash it, and the auto-updater would never see the version.
Publishing is also the human gate: it is the moment someone has actually
looked at the bundles.

## Pre-releases

To try a build before everyone gets it, tag it with a suffix: `v0.5.47-rc.1`
(`-beta.N`, `-alpha.N` work the same). Everything else is the same flow.

```bash
git tag v0.5.47-rc.1 && git push origin v0.5.47-rc.1
```

`release-native.yml` sees the `-` in the tag and makes the draft a **prerelease**.
Publish the draft when its bundles are attached and smoke-tested. Then:

- `releases/latest` ignores it, so the statusbar badge and the auto-updater never
  offer it; `bump-homebrew.yml` skips it (`!release.prerelease`).
- `release-image.yml` does not move `:latest` (the raw `latest` tag is off when
  the tag has a `-`) — hosts keep pulling the last stable image. The rc is
  available as `:0.5.47-rc.1`.
- **About → Pre-releases → Look for a pre-release** finds it and offers the
  installer for that machine (`/api/updates/prerelease`). It is a manual
  download; nothing installs by itself. An rc install compares as *older* than
  its own final release, so once `v0.5.47` is published the badge offers it.
- On Windows the prerelease is built as NSIS only: WiX (msi) cannot take a
  non-numeric prerelease version.

When it holds up, tag the final: `git tag v0.5.47 && git push origin v0.5.47`.

## Troubleshooting

| Symptom | Where to look |
| --- | --- |
| No draft appeared | **Release native app** → the `verify` job. Parity tests gate the builds. |
| Draft is missing the dmg | The macOS job. The server is compiled on the build host (`bun compile --aot`, D-141), so each macOS arch has its own job and nothing cross-compiles. |
| Draft is there but a macOS or Linux job failed at the end | **Smoke-test the compiled server**: the server compiled with Bun did not start on an empty data folder. Do not publish; its log is in that step. |
| Release published, cask still old | **Bump Homebrew tap** in this repo. A 401 there means `HOMEBREW_TAP_TOKEN` expired (see below). |
| Bump ran green, cask still old | The tap's **bump** run. The guard logs `already at <version>; nothing to bump` when the dmg's version already matches. |
| Cask points at a version that 404s | The dmg name must match `Nexus_<version>_aarch64.dmg`. A renamed bundle breaks the cask's url template. |
| Apps do not self-update | Only CI tag builds do (`build-info.json` carries `release: true` only when `NEXUX_VERSION` came from a tag). `NEXUX_AUTO_UPDATE=0` also turns it off. See D-93. |
| Host pulled an old image | `:latest` only moves on a `v*` tag; pushes to main publish `edge`, never `latest`. |

### The Homebrew hop depends on a token

`bump-homebrew.yml` authenticates its `repository_dispatch` with
`HOMEBREW_TAP_TOKEN`, a fine-grained PAT scoped to `ideascoldigital/homebrew-tap`
with `Contents: Read and write`. It belongs to a person and **expires**, and
when it does the release publishes normally while only the dispatch fails with
a 401 — nothing in the release itself looks wrong.

The fallback needs no token: run the tap's **bump** workflow by hand from its
Actions tab with the app name (`nexus`) and the version (`0.3.6`). It does
exactly what the dispatch would have done.
