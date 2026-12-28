# @nexux/web — Architecture

> The product: "Nexux — AI Dev Orchestrator". Next.js 16 (App Router, Turbopack) + React 19 + Tailwind v4 + shadcn/ui. Local-first: SQLite via Prisma, Ollama/LanceDB search, no cloud required.

## Layout

```
src/
  app/(dashboard)/    # pages, wrapped in AppShell (persistent sidebar)
  app/api/            # REST route handlers, grouped by domain (see below)
  components/         # by domain: layout, features, projects, stack, definition,
                      #   assistant, terminal, github, gitlab, settings, ui (shadcn)
  services/           # thin fetch layer over /api, typed with @nexux/db types
  lib/                # server-side logic: sandbox-manager, task-manager,
                      #   task-scheduler, dev-console, telegram, workspace,
                      #   stack/* (own ARCHITECTURE.md)
  instrumentation.ts  # Next server-startup hook (see Startup)
  hooks/              # use-mobile, use-toast
  providers/          # React Query provider (staleTime 5s, no refetch-on-focus)
  i18n/               # English (default) and Spanish: messages per namespace, useT/getT (D-134)
```

## Routes

| Route | Purpose |
|---|---|
| `/` | Dashboard: projects with live state, activity, active sandboxes (server component, direct Prisma) |
| `/projects`, `/projects/new` | List + creation wizard (basics/repos → definition → stack → orchestrate) |
| `/projects/[id]` | Tabs: Overview, Features (kanban), Sandboxes, Terminal |
| `/agents`, `/skills` (+ new/edit) | Agent & skill registries |
| `/conversations` | Global conversation list (cost, model, agent) |
| `/terminal` | Full-screen xterm |
| `/settings` | Credentials (cloud/git/Claude tokens), Telegram, GitHub, models |

## API surface (by domain)

- `projects/[id]/…` — bulk of it: `sandboxes` (dev/health/preview/vscode/password/bootstrap-log), `tasks` (+screenshots), `features`, `roadmap` (generate/apply), `dev-phases`, `document/sections/…/revisions`, `stack` (detect/compose/up/down/status/logs/assistant), `orchestration`, `brain`, `index`, `search`, `skills`, `agents`, `repositories`, `env-vars`, `schedules`, `definer/init`
- `assistant/chat` — 5 flow types: agent / skill / code single-agent, project-definer orchestrator+specialists, stack-assistant tool-calling
- `agents`, `skills` (+sync), `conversations`, `credentials`, `github`, `gitlab` (accounts/projects/groups/epics/resolve/sync/issues — one entry per instance, gitlab.com or self-hosted; import scoped by project, group or epic), `telegram/bot`, `embeddings` (health/install-model/install-lance/test), `settings`, `terminal/info`, `health`

## Startup

`src/instrumentation.ts` (`register()`) runs once per server boot in **every** target — `next dev`, `next start`, Docker, the Tauri sidecar — and is skipped on the edge runtime. It is the app's only process-lifecycle hook:

1. **Terminal server in-process** — imports `@nexux/terminal/terminal-server` and calls `startTerminalServer()`. No separate process anymore; opt out with `NEXUX_DISABLE_INPROC_TERMINAL=1` (e.g. when running the standalone one in dev, to avoid a port clash).
2. **`ensureDefaultWorkspace()`** — the seeded default must exist before any scoped query runs.
3. **Telegram poller** (`NEXUX_DISABLE_TELEGRAM=1` to skip) — idles on 30s Settings polls until a bot token is set.
4. **Task scheduler** + **crash recovery** (`NEXUX_DISABLE_SCHEDULER=1` to skip both): `recoverOrphanSandboxes` settles sandboxes whose provision/destroy died with the previous process, then `recoverPendingLaunches` re-attaches supervision to queued launches and `recoverDevQueues` fails orphaned running prompts and resumes queued ones.

Each step is individually try/caught — a failing subsystem logs and the server still boots.

## Workspaces

Lightweight scoping layer in `lib/workspace.ts`, designed so everything predating it keeps working:

- `DEFAULT_WORKSPACE_ID = "ws-default"`; the active one travels in the plain `nexux-workspace` cookie, read via `next/headers` by server components and API routes, set by the sidebar switcher. Unknown or stale ids fall back to the default.
- Settings stay in one key/value table: `scopedSettingKey` prefixes non-default workspaces (`ws:<id>:<key>`) while the default keeps bare keys. `getWorkspaceSetting` falls back to the global key, so a workspace without its own token inherits it rather than breaking.
- The embedder's Ollama follows the same rule: `lib/ollama-host.ts` reads the workspace's `ollama_url` (Settings → AI Providers) and passes it to `@nexux/embeddings`, which falls back to `OLLAMA_URL`, then localhost. Settings routes resolve through the active workspace; search, indexing and the assistant services through the project's.

## Data flow

- **Client:** components → React Query hooks → `services/*` fetch layer → `/api` routes. Prisma types imported end-to-end from `@nexux/db`.
- **Server components** hit Prisma directly (`force-dynamic` where live).
- **Real-time:** xterm over WS to `@nexux/terminal` — the client asks `/api/terminal/info` for the live port rather than hardcoding it (3002 standalone / 3032 Tauri / 3102 native dev); agent stream events typed by `@nexux/core`.
- **Telegram:** long-polling bot singleton in `lib/telegram.ts` (survives hot reload) — per-project routing, task/sandbox notifications, reply-to-control, screenshots, `/tasks` `/sandboxes` commands. Every proactive notice passes `lib/telegram-presence.ts` (sent only while the user is away from the Mac; questions and approvals wait for that), and where the chat has topics each conversation and bot gets its own (`lib/telegram-topics.ts`, D-157). Where each chat's notices go — the main chat or a group of its own, linked with a one-use `startgroup` link, and muting — is `lib/telegram-places.ts` (D-158).
- **Forms:** react-hook-form + zod. **No** Redux/Zustand — React Query + localStorage (assistant chat) only.

## Key subsystems

- **Vault (spec 32):** `lib/vault-items.ts` (types, validation, `toPublicItem`, `{{secret:name}}` resolution, host matching), `app/api/vault/*` (CRUD; secrets never returned), `lib/bot-vault-access.ts` (per-prompt tokens), `app/api/bots/:id/vault{,/fill}` (what the in-computer `vault` MCP server calls; `fill` types via `@nexux/sandbox` `typeIntoBotBrowser`), `components/vault/*` (Settings → Vault and the bots view dialog). Boot seals leftovers via `ensureVault()` in `instrumentation-node.ts`.
- **Connect Apps (spec 35):** `lib/connectors.ts` (pure catalog: fields, steps, token checks, the MCP server each app becomes), `services/connector-store.ts` (Connector rows, sealed config, per-bot access, `connectorServersFor` used by the bot manager), `app/api/connectors/*`, `components/connectors/connect-apps.tsx` (catalog + per-app setup; dialog in the bots view, tab in Settings).
- **Chat attachments:** `lib/bot-attachments.ts` (pure: safe names, the Markdown links a message carries, splitting them back out, the paths the bot reads), `lib/bot-uploads.ts` (store an upload under `bot-files/<bot>/up-<id>/`, copy a message's attachments into the computer with `copyToBot` when it runs), `app/api/bots/:id/uploads` (multipart, 25 MB). The composer in `bot-chat.tsx` takes the paperclip, drops and pastes; served back by the existing files route.
- **Bot skills (spec 38):** `lib/bot-skills.ts` (pure: the "/" menu options, `/<skill>` spelled out for the bot), `lib/bot-skill-files.ts` (a skill as files: its folder on disk, or a SKILL.md made from the row), `services/bot-skill-store.ts` (the loaded skills, read by the manager before each prompt), `lib/skill-install.ts` (skills.sh install, shared with the Skills page), `app/api/bots/:id/skills` (GET library + loaded, PUT the set, POST install & load), `components/bots/bot-skills.tsx` (the slash menu and the /skills dialog). `syncBotSkills` in sandbox writes them to `~/.claude/skills` in the computer.
- **Gmail connector (spec 34):** `lib/gmail.ts` (pure: consent URL, PKCE, RFC 2822 builder, message reading, account access), `services/google.ts` (the user's OAuth app in Settings, state, exchange, refresh, accounts, Gmail calls), `app/api/google/*` (app, OAuth start/callback, accounts), `app/api/bots/:id/gmail` (what the in-computer `gmail` MCP server calls, with the per-prompt vault grant), `components/vault/google-accounts.tsx` (Connect apps → Gmail / Google Calendar). The mail card route sends through it when the From is a connected account.
- **Google Calendar connector (spec 36):** same OAuth app and account rows as Gmail; an account's apps come from its token's scopes (`grantedApps` in `lib/gmail.ts`). `lib/google-calendar.ts` (pure: event builder, validation, summaries), `services/google-calendar.ts` (API calls), `app/api/bots/:id/calendar` (what the in-computer `calendar` MCP server calls).
- **Bots (spec 31):** `lib/bot-manager.ts` (session lifecycle, per-session prompt queue, idle reaper, boot recovery) and `lib/bot-view.ts` (pure shaping + input schema) over `@nexux/sandbox` `bot.ts`. Routes under `/api/bots`. UI: `/bots` → `components/bots/bots-view.tsx` (team rail, chat, live noVNC computer panel), in its own `(bots)` route group so the simple view shows bots only — no AppShell sidebar, header or status bar. A bot belongs to a workspace (D-87): the list and creation are scoped to the active one, and the title bar carries `WorkspaceSwitcher variant="compact"`. Starting over (spec 37, D-98) is three separate things: `clearBotContext` (drops the Claude session and sets `Bot.contextClearedAt`, the line `withEarlierContext` replays from), `deleteBotConversation` and `restartBotSession` (stop + start, queued prompts re-pointed), reachable at `DELETE /api/bots/:id/context`, `DELETE /api/bots/:id/runs` and `POST /api/bots/:id/session/restart`; the bot asks for a restart itself with a `restart` block (`lib/bot-restart.ts`). `lib/bot-mcp-auth.ts` + `/api/bots/:id/mcp[/login]` report what each of its MCP servers says and open an OAuth sign-in on the bot's own screen.
- **Project conversations (spec 44, D-137):** a project's chat (`kind:"nexus"`) holds `BotConversation`s. `services/bot-conversations.ts` (create, settle, delete, where each works) over `lib/bot-conversations.ts` (pure shaping) and `lib/conversation-worktrees.ts` (checkout for the first, git worktree per other, `worktreeUnshared`); `lib/nexus-assistant.ts` drains one queue per conversation, at most 3 at once. Places: `lib/conversation-places.ts` (pure: kinds, labels, options, notes) and `services/conversation-places.ts` (project default, a dedicated muted sandbox per conversation through `launchSandbox`, moving, release on Done); a sandbox place runs through the sandbox's dev console. Routes `/api/bots/:id/conversations[/:conversationId]` and `/api/bots/:id/places`; UI `components/bots/project-conversations.tsx` (list, `PlaceChip`).
- **Sandbox orchestration:** `lib/sandbox-manager.ts`, `lib/task-manager.ts`, `lib/task-scheduler.ts`, `lib/dev-console.ts` — wraps `@nexux/sandbox` (provision → bootstrap → run agent task → notify). UI: `project-sandboxes`, `dev-console` (continuous agent session w/ prompt queue), `run-on-sandbox-dialog`, `scheduled-tasks-card`.
- **Dual brain:** a project's `brain` (`claude` | `opencode`, per `ProjectBrain`) picks which agent CLI runs delegated work. Callers go through `@nexux/sandbox`'s `runAgentTask(policy.brain, …)` and stay brain-agnostic; only model selection (`claudeModel` vs `openCodeModel`) and sandbox provisioning (`installOpenCode`, auto-on when `brain=opencode`) branch on it.
- **Features kanban:** drag between status columns (native HTML5 DnD), optimistic updates + rollback; Queue column wired to the dev sandbox. Roadmap generator bridges the definition document → DevPhases + Features (propose-then-Apply, nothing persisted without Apply).
- **Stack canvas:** React Flow graph of services → compose via `@nexux/harness` `generateCompose`; detect/up/down/logs; tool-calling stack assistant. Logic in `lib/stack/` — see its [ARCHITECTURE.md](src/lib/stack/ARCHITECTURE.md).
- **Definition:** multi-role chat + phase-driven document with sections/revisions (project-definer agents).
- **Translations (D-134):** `src/i18n/` — `messages/{en,es}/<ns>.ts` (es typed as `typeof en`), `useT(ns)` / `getT(ns)` / `translator(locale, ns)`, the `nexus-locale` cookie read by the root layout, the picker in Settings → Appearance. New UI text goes in its area's namespace in both languages; `i18n.test.ts` checks placeholders and tags match.
- **Command palette:** ⌘K nav + semantic search via `@nexux/embeddings`, and quick actions (light/dark, theme and language pages; D-135).
- **Appearance:** `lib/appearance.ts` — width, zoom, mode and the dark/light palettes (D-135), each in localStorage and applied before first paint by `APPEARANCE_BOOT_SCRIPT`; the palette blocks are in `app/globals.css`.

## Package consumption

`@nexux/db` dominates — Prisma client and types flow end-to-end through routes, server components and services. `config` (paths, ports, data dir) is spread thinly across routes and `lib/`. The rest are localized: `sandbox` in `lib/` (sandbox/task/dev-console managers), `storage` in `lib/stack/*` plus the directory-browsing routes, `embeddings` in the search / index / health routes and assistant services, `harness` in `lib/stack/*` for compose generation, `core` re-exported through `types/index.ts` for stream event types, and `terminal` in `instrumentation.ts` alone.

## Runs as

- Standalone dev: `pnpm dev` → :3000 (terminal :3002, in-process).
- Tauri sidecar: built Next server on :3030 (terminal :3032) — see `apps/native/ARCHITECTURE.md`.
