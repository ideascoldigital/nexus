# Spec 35 — Connect Apps

**Status:** shipped (v1) · 2026-11-22 · see D-92

## Problem

Bots reach most services through their browser, and browser sign-ins do not
last: each wake-up is a new machine to the service, and Google in particular
signs it out (spec 34). For anything with an API there is a sturdier path —
the service's MCP server with a token — but setting one up meant writing MCP
JSON per bot and a `{{secret:…}}` in the vault.

## What it is

A catalog of apps (`lib/connectors.ts`), connected once from **Connect apps**
(the blocks button in the bots view, or Settings → Connect apps):

| Kind | Apps |
|---|---|
| Built into Nexus | Gmail (spec 34), Google Calendar (spec 36) |
| MCP in the bot's computer (`npx`) | Slack, Notion, Airtable, MongoDB, PostgreSQL, Supabase, HubSpot, Brave Search |
| Remote MCP over HTTP with a token | GitHub, Stripe |

Each entry has the steps to get its token (with links), its fields (a secret,
plain text, or a toggle such as **Read only**, on by default for databases and
GitHub), and which bots may use it (all by default, like the vault).

## How it works

- `Connector` row per connected app, id = catalog id; `config` (what was typed,
  tokens included) is sealed by the vault extension. The browser only learns
  plain values and *which* secrets are set; an empty secret on save keeps the
  stored one.
- On every prompt the bot manager adds `connectorServersFor(botId)` to the
  bot's MCP servers. The bot's own server of the same name wins. The system
  prompt already tells it to prefer an MCP server over clicking through the site.
- Unlike Gmail (spec 34), where the token never leaves Nexus, an MCP
  connector's token is in the bot's computer while it works (the server's env
  or headers). A bot could read it, so the UI asks for read-only, narrowly
  scoped tokens and limits each app to the bots chosen for it.
- Disconnect deletes the row; bots lose the app on their next message.

## Connecting from the chat

A bot used to answer "add a MongoDB server in Nexus" with setup steps, or ask
for the connection string in the chat. Now its system prompt lists the catalog
apps it does not have (`connectable`: MCP apps without a server for it; Gmail and
Calendar when it has no account and reaches Nexus), and it asks for one by
ending a reply with:

```connect-app
{"app": "mongodb", "reason": "to read the new and existing sign-ups"}
```

`lib/bot-connect.ts` pulls the block out in `splitReply`; the chat shows a
`ConnectAppCard` — the app, why, Connect — whose dialog is Connect Apps' own
`McpSetup` form, starting with only that bot allowed. Saving goes straight to
`/api/connectors`, then the card sends "I connected MongoDB…" as the user's
message; MCP servers load per message, so that very reply has the tools. An app
already connected for other bots shows "Let <bot> use it" instead (adds the bot
to `botIds`). Works in every bot's chat, not only project chats.

### In the Nexus chat

The Nexus chat (spec 39) offers and uses the whole catalog too, as its own bot
row — the same per-app bot lists decide. Gmail, Calendar and Drive go through
Nexus (`nexux_gmail_*`, `nexux_calendar_*`, `nexux_drive_*`; `services/*-tools.ts`
is the one implementation behind both the bots' relays and these tools). An MCP
app is added to the chat's `--mcp-config` with `mcp__<id>` allowed: it has no
computer, so a local server (`npx`) runs on this Mac. `lib/nexus-apps.ts` starts
it through a tiny `node -e` launcher that hands it only PATH, HOME, a few locale
variables and its own `env` — never Nexus's environment (the Claude token, the
vault key); its secret stays in `env`, off the command line. Remote servers
(GitHub, Stripe) are used as they are. The chat's instructions list what it
has and what it can ask for (`connectable`), and the inbox previews a reply
that is only a card as "Wants to connect MongoDB".

## Not in v1

- Apps whose MCP needs OAuth (Vercel, Linear, Cloudflare, Figma): an MCP OAuth
  client in Nexus. (Google Drive took the other road — more scopes on the Google
  app, spec 41 — as Calendar did, spec 36.)
- Checking a token works before saving (each app has its own "who am I").
- The Mac's own apps (Messages, Notes, …): bots run in Linux computers.
