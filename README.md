<p align="center">
  <img src="docs/assets/nexus-logo.svg" width="96" alt="Nexus logo" />
</p>

<h1 align="center">Nexus</h1>

<p align="center">
  <strong>AI teammates with a computer of their own — running on your machine.</strong><br/>
  Give a bot a job and it works on <em>its own</em> Linux desktop with Chromium, in a chat you
  watch, interrupt and take over. Describe a whole team in a chat — the bots, the skills that
  hold how they work, their schedule and their guardrails — and hand it over as one folder.
  It also runs the dev work: a project chat provisions disposable sandboxes where
  Claude Code implements features and opens pull requests.
  <br/><br/>
  Local-first: your data, your sign-ins and your keys stay on your machine.
  No cloud account required to start.
</p>

<p align="center">
  <a href="https://github.com/ideascoldigital/nexus/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/ideascoldigital/nexus?display_name=tag&sort=semver" /></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" /></a>
</p>

![The Nexus inbox: bots on the left grouped by the team they came from, the chat in the middle, the bot's routines and computer on the right](docs/images/bots-team-inbox.png)

---

## Why you'd want it

- **Work that needs a browser, not an API.** A bot gets a real Chromium on a real desktop, so it can use the sites that have no API — and you watch it, live, and type the password yourself when it hits one.
- **Nothing leaves the machine.** Containers, database, vault and browser sessions are local. Secrets are sealed at rest and bots fill a login form without ever reading the password.
- **A team, not a prompt.** Judgement lives in skills; who does what, on what schedule, within what limits lives in a `TEAM.md` that Nexus writes for you from a chat. Both travel together, so what you hand over is a way of working, not a wiring diagram.
- **It can't send on its own.** A bot with a channel writes the message; you approve it. Quotas are spent at the write and a breaker stops a channel that nobody is answering.
- **It cleans up after itself.** Idle computers sleep and wake in seconds with their files, sign-ins and memory intact; sandboxes self-destroy when their task is done.

## Install

**macOS (Apple Silicon)** — with Homebrew:

```bash
brew tap ideascoldigital/tap
brew trust ideascoldigital/tap
brew install --cask ideascoldigital/tap/nexus
```

Keep `--cask` and the full name: `brew install nexus` installs an unrelated
formula from homebrew/core.

**Windows, Linux and Intel Macs** (and macOS without Homebrew) — download the latest build
from [Releases](https://github.com/ideascoldigital/nexus/releases/latest):
`Nexus_<version>_x64-setup.exe` or `.msi` for Windows, `.AppImage`, `.deb` or
`.rpm` for Linux, `Nexus_<version>_aarch64.dmg` (Apple Silicon) or
`Nexus_<version>_x64.dmg` (Intel) for macOS. The macOS bundle is
ad-hoc signed and not notarized; the cask clears the quarantine flag for you,
and after a manual install `xattr -dr com.apple.quarantine /Applications/Nexus.app`
does the same.

**Updates install themselves.** A release build checks GitHub a minute after
launch and every hour after that, downloads and installs a newer release in the
background, and shows *Nexus vX is installed — Restart*; nothing restarts until
you click it, so a bot is never cut off mid-task. On Windows the installer takes
over and reopens the app; on Linux this covers the AppImage (a `.deb` or `.rpm`
install updates by installing the new package). To turn it off, give the app `NEXUX_AUTO_UPDATE=0` — an app
opened from the Finder does not see your shell's variables, so on macOS use
`launchctl setenv NEXUX_AUTO_UPDATE 0` and reopen it. `brew upgrade --cask nexus`
works too.

**A 24/7 server** — run the image `ghcr.io/ideascoldigital/nexus` on a VM; see
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Or build from source: [Quick start](#quick-start).

## What it does

### Bots — AI teammates with a computer of their own

- **A team, each with a job.** Ask a bot for something in a chat and it works on **its own Linux desktop with Chromium** — a Docker container, local or on a remote Docker endpoint — that you watch live, in a dialog, beside the chat or under its details, and can take over to type a password yourself.
- **Its computer sleeps, it doesn't die.** Idle or turned off, the container stops with Chromium closed properly; the next message wakes *the same machine* in seconds, with its files, its browser sign-ins (Google included) and its Claude conversation intact. It runs on your clock, and its Chromium wears the bot's colour so you can tell two screens apart.
- **It notices what happens off-screen.** When a bot stops to ask you something, Nexus watches its browser tabs over DevTools for up to 15 minutes, spending no tokens. Approve a 2-step verification on your phone and the bot wakes by itself and carries on.
- **In the chat** — attachments (paperclip, drag and drop, paste a screenshot), choice buttons when it needs a decision, email cards you edit before they go (a batch of them as one list, approved once), images and files it hands back, `/` for skills and `@` for teammates. Clear its memory, delete the conversation or give it a fresh computer without losing the chat.
- **Routines** — a bot takes on recurring work on a cron schedule in your time zone, created from the chat.
- **Teamwork** — bots hand parts of a task to the teammate whose job it is, share a workspace folder you see on your Mac, and share browser sign-ins (except Google, which refuses shared sessions).
- **It tells you when it's done** — a bell in the inbox for what needs you and what finished, system notifications, Telegram or Slack, or a phone call.

### Teams — built by talking, handed over as a folder

A team is a few bots with a job each, the skills that hold *how* they work, what
runs on a schedule, and the limits they stay inside. You don't author any of
that. Under the two cards in the New bot dialog there's one quiet line —
*Several of them, working together? Build a team* — that opens a chat with
Nexus. It asks the channel first (the thing that doesn't transfer between
companies), then the skill, then where the data lands, then who approves — short
questions, usually as cards you tap rather than paragraphs you write.

![The New Bot dialog: Assistant and Project side by side, and under them the line "Several of them, working together? Build a team"](docs/images/new-bot-build-a-team.png)

Nexus then writes the `TEAM.md` itself and asks you to confirm a summary of what
it would install **before it installs anything**. Saying yes writes ordinary bots, their skills
and their routines in one go — and the team *disappears as a thing to manage*.
No team view to keep in sync, no builder: what's left is bots in your inbox,
which only group under a heading once there are two groups to show.

![The team sheet: the channel, the spreadsheet, the daily quota, the cadence, the breaker and the approval rule, and the four bots the team installed](docs/images/team-detail-sheet.png)

- **The folder is for travelling, not for typing.** `TEAM.md` plus its skills is how a team moves between computers. Someone else's arrives through **Settings → Backup & migration**, next to config import, and its preview — the bots, the skills, where the data lands, what runs unattended, what it may spend — is the point of it: reading a stranger's YAML is no way to learn what you're adopting.
- **Skills travel inside.** A team that only names its skills hands over nothing. The cadence, the questions to ask, what is never said — the judgement someone earned by doing the work — ships in the folder.
- **The send is a gate.** A bot with a channel cannot send: it writes the message, the chat shows an editable card, and the approval is an API call the bot cannot make for itself. On a channel that goes out under your own number, approval cannot be switched off at all.
- **One approval can cover a batch, and approving isn't sending.** Twelve emails in one reply come as one list — subject, recipient and first line per row, any row opening in place to edit — because a design that demands twelve taps gets twelve taps without reading. Nothing leaves in that request: each email is scheduled with its own turn and handed over one tick at a time, paced by the team's own window, so closing the tab doesn't stop what you said yes to. The dialog names the three things that actually get you marked as spam, with the real numbers — and says the pace is the weakest of them.
- **Limits that are real.** A daily quota spent at the write, a cadence (how many touches, how many a day, between which hours), and a breaker that stops a channel after 15 messages with no reply — because the alternative is finding out at the ban.
- **One sheet for what they share** — the channel, the spreadsheet, the counters, who approves. It edits only the three numbers that live nowhere else; a job, an instruction or a routine is edited on the bot itself.
- **Export captures it back.** Point it at a running team and you get a `TEAM.md` of what you have today, ready to hand over. The file you installed from is never rewritten.

*Not done yet:* creating the team's spreadsheet from its `store` block (you make
the sheet, the team fills it), and editing the `TEAM.md` Nexus wrote — refining a
team after the fact still means the folder.

### The apps they use

![Settings → Apps for bots: a catalog of Gmail, WhatsApp, Slack, Google Calendar, Drive and Sheets, Notion, Airtable, GitHub and databases, each with a Connect button](docs/images/connect-apps.png)

- **Connect once, use everywhere.** **Gmail**, **Google Calendar**, **Google Drive** and **Google Sheets** go through your own Google OAuth app — bots search, draft and send mail, read the agenda, find free time and schedule, read and write the spreadsheet you point them at. Tokens are sealed and never leave Nexus. Plus **Slack**, **Notion**, **Airtable**, **MongoDB**, **PostgreSQL**, **Supabase**, **HubSpot**, **Stripe**, **GitHub** and **Brave Search** as MCP servers, read-only by default for databases and GitHub. You choose which bots may use each one.
- **Channels** — where Nexus reaches you and takes your reply: **Telegram** (with remote control from your phone), **Slack** (reply in a thread to follow up), **WhatsApp** through Simplifybot, and **phone calls** through ElevenLabs when a bot finishes, needs you or fails.
- **Vault** — passwords, API keys, cards and contact details **sealed at rest** (AES-256-GCM, the key in the macOS Keychain or a `vault.key` file on Linux hosts). Bots fill a login form from the vault **without ever reading the secret**, and only the bots you choose may use each entry.
- **Skills** — load skills from your workspace library onto a bot, or search [skills.sh](https://skills.sh) and install one from the chat. Each loaded skill becomes a `/<name>` command.

### Projects, sandboxes and agent runs

> **Where this lives today.** Nexus opens on the bots view, and that is the whole
> app: a **project chat** creates the project with you — a folder, Git repos or
> just an idea — clones it, recognises its stack and drives it from there, and
> Settings opens as a modal over it. The dashboard pages that used to hold the
> rest (projects, kanban, stack canvas, catalogs) are still in the
> code but redirect to `/bots` while each flow gets its chat equivalent — see
> [D-102](docs/DECISIONS.md). The machinery below is what those chats drive.

- **Sandbox providers**: Civo, AWS EC2 (Terraform) or a **local Docker container** (free, same bootstrap, DinD for stack services), and remote Docker endpoints over `ssh://` or a `unix://` socket.
- **Task pipeline**: branch → Claude Code implements/tests/commits → push → **pull request** with product screenshots and an optional **Cloudflare live-preview URL**. Per-project Claude model (Sonnet/Opus/Haiku).
- **Agent brains**: Claude Code by default, **OpenCode** as a second delegable brain (75+ providers via saved LLM credentials).
- **Dev sandboxes**: mark a sandbox as dedicated and drive it from a chat-style **dev console** — serial prompt queue, continuous session, no PR ceremony, live log tail, screenshot delivery.
- **Lifecycle**: ephemeral sandboxes that self-destroy after their task, cron/one-shot **scheduled tasks** (launch → run → PR → destroy), pause/resume for Docker sandboxes, crash-safe recovery on boot.
- **Semantic search** — LanceDB + Ollama embeddings over repos and project docs; powers ⌘K and the context injected into remote agents.
- **Workspaces** — hard isolation boundaries: each owns its projects, bots, catalogs, credentials and settings.
- **Imports** — GitHub issues and **Projects V2 boards**, GitLab (self-hosted included) by project, group, epic or **any pasted URL**, and ClickUp lists, each linking provenance back to where the work is tracked. Their dialogs live on the feature board, so today they are driven through the API and MCP while that flow moves into the chat.

### Automation & APIs

- **MCP control surface** — `/api/mcp` (streamable HTTP) lets a local Claude or any MCP client list projects, inspect activity, send tasks, create projects, install a team and launch/power sandboxes, gated by `nxs_…` API tokens with **blast-radius scopes** (`sandboxes:write` — real money — is separable from `tasks:write`).
- **Config export/import** — move an install between machines as one JSON file: configuration by default, secrets only opt-in and **sealed with a passphrase** (scrypt + AES-256-GCM), machine state never. Imports converge (upsert by id) with a dry-run preview, and `?template=true` produces a structure-only file to hand a teammate.
- **In-app terminals** — WebSocket ptys into the host and every sandbox, opened from the bot panel, with per-pane shell picking (PowerShell, cmd, or any WSL distro on Windows).

### Desktop & 24/7 deployment

- **Native app** — Tauri v2 shell for macOS, Windows and Linux bundling the dashboard as a Node sidecar, with **automatic updates**: new releases download and install in the background, then wait for you to restart (see [Install](#install)).
- **Nexus hosts** — run the server image (`ghcr.io/ideascoldigital/nexus`) on a VM via docker-compose, ideally bound to a **Tailscale address** (the dashboard has no auth — see [SECURITY.md](SECURITY.md)); hosts report their build, self-update from the UI, and reclaim their own disk. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Repo layout

| Path | What |
|---|---|
| `apps/web` | Next.js 16 app (App Router, Tailwind, Base UI) — the bots view, ~240 API routes, bot/sandbox/task orchestration |
| `apps/native` | Tauri v2 desktop shell bundling the web app as a Node sidecar |
| `packages/db` | Prisma 7 + SQLite (better-sqlite3) — local database, ~60 models |
| `packages/sandbox` | Sandbox provisioning (Terraform templates, cloud-init bootstrap, Docker/SSH exec, Claude/OpenCode runners) and bots' computers |
| `packages/harness` | Local docker-compose generation & stack runner |
| `packages/embeddings` | LanceDB + Ollama (nomic-embed-text) semantic index |
| `packages/terminal` | node-pty WebSocket terminal server |
| `packages/core` / `packages/config` / `packages/llm` / `packages/storage` | Shared enums, config, LLM providers, fs storage |

## Quick start

```bash
pnpm install
pnpm dev          # Nexus on http://localhost:3333
```

`pnpm dev` runs on its own database (`apps/web/data/dev.db`) and data folder
(`~/.nexux-dev`), migrated on every start, so it never collides with an installed
Nexus app (instance lock, Telegram poller, scheduler). It starts empty; the
installed app keeps its own data.

Desktop: `pnpm dev:native` (dev) · `pnpm build:native` (bundle into
`apps/native/src-tauri/target/release/bundle/`).

**Requires** Node 20–24 (an LTS line; Node 25's experimental `localStorage`
breaks `next build`'s prerender), pnpm ≥ 10, and a Rust toolchain for the
desktop app. The bundle ships the `node` that built it, so build with the Node
you want the app to run on. A bundle built from a checkout **does not update
itself** — only release builds from CI do; otherwise it would replace your build
with an older published release.

| Optional dependency | Enables |
|---|---|
| Docker | Bots' computers, local sandboxes, stack runner, DinD services |
| Claude Code token (`claude setup-token`) | Bot runs and agent runs on sandboxes |
| Google OAuth app (Desktop client) | Gmail, Calendar, Drive and Sheets for bots |
| Ollama (`nomic-embed-text`) | Semantic search & agent context |
| Terraform | Civo/AWS cloud sandboxes |
| GitHub/GitLab/Bitbucket token | Private clones, pull requests & issue/board imports |
| Telegram bot token | Notifications & remote control |
| Slack bot (+ app) token | Notifications & thread-reply follow-ups |
| Simplifybot account | WhatsApp for bots, and WhatsApp notifications |
| ElevenLabs API key (+ a number) | A phone call when a bot finishes, needs you or fails |
| ClickUp OAuth app | Task imports |
| OpenAI API key | Assistants (stack, features, recommendations) |

Keys and provider credentials are managed in **Vault** and **Connect apps**
(sealed at rest in SQLite, masked in the UI, never committed).

## Releasing

Push a tag: `git tag v0.3.6 && git push origin v0.3.6`. `release-native.yml`
syncs every manifest's version from the tag, builds macOS (arm64), Linux and
Windows, and attaches the bundles to a **draft** release; `release-image.yml`
publishes the server image. **Publishing the draft is the release**: installed
apps pick it up on their next check, and `bump-homebrew.yml` points the
[Homebrew cask](https://github.com/ideascoldigital/homebrew-tap) at it.
Prereleases are skipped by both.

The auto-update and the cask download releases anonymously, so they need the
repository to be public. To try a build without releasing, run **Release native
app** by hand from the Actions tab: it uploads the bundles as workflow artifacts
(14 days) and publishes nothing.

The full walkthrough, with a pipeline diagram, is in [docs/RELEASING.md](docs/RELEASING.md).

## Docs

- [AGENTS.md](AGENTS.md) — agent guide (rules, commands, conventions)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — architecture map (+ per-module `ARCHITECTURE.md`)
- [docs/PROGRESS.md](docs/PROGRESS.md) — state & timeline
- [docs/DECISIONS.md](docs/DECISIONS.md) — decision log
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — running it on a 24/7 host (read the security notes first)
- [docs/RELEASING.md](docs/RELEASING.md) — cutting a release (tag → draft → publish → Homebrew, with a diagram)
- `specs/` — design specs (bots, vault, skills, connectors, teams, sandbox provisioning, embeddings, …)

## Security

The dashboard has **no authentication** — it is designed to run on
`localhost` or a private tailnet, never on a public interface. See
[SECURITY.md](SECURITY.md) before deploying anywhere, and report
vulnerabilities privately through GitHub security advisories.

## Contributing

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for setup,
conventions and the PR checklist.

## License

[AGPL-3.0](LICENSE) © Ideascol.

Run it, read it, change it, pass it on. Installing Nexus on your own machine and
using it for anything — personal, commercial, whatever you like — asks nothing
of you. The obligation starts only if you run a **modified** Nexus as a network
service for other people: then you have to offer those people its source
(AGPL §13). That is the whole point of the choice — nobody takes Nexus, closes
it and resells it as their own product or their own SaaS.

Releases up to and including **v0.5.28** went out under the MIT license and stay
MIT ([LICENSE-MIT](LICENSE-MIT)); v0.5.29 onwards is AGPL-3.0. Contributions
come in under the [CLA](CLA.md): you keep the copyright on what you write, and
Ideascol gets the right to ship it under other terms too.

### No warranty — you are the operator

Nexus is provided **as is, without warranty of any kind**, and Ideascol accepts
no liability for what it does on your machine (AGPL §§15–16). That is not
boilerplate here. Nexus runs bots that act on your behalf: they open your
accounts with your sign-ins, send messages as you, run commands, and spend money
on the APIs you connect. **You are the one operating them**, which means you are
responsible for what they send, what they spend, what they delete, and for
staying inside the law and the terms of the services you point them at. Try
things on an account you can afford to break before you point one at a real
inbox or a real phone number.
