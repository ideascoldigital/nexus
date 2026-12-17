# 43 — Work teams: the bots, the channel and the sheet, packed and shared

**Status:** built (v1, phases 1–4 except the store) · 2026-12-13 · see D-125

## Goal

A small company sets up its own way of working — a few bots with a job each,
the skill that holds how they do it, where the data lives, what runs on a
schedule — and keeps it as one portable thing: a **team**. Installing someone
else's team brings their criteria, not just their wiring. The first team is
sales: find prospects, write to them, report what happened, with no CRM.

Nothing here is a new section of the app. A team is seed data, the
way `SeedData` (spec 29) is seed data for a database: once it is planted, what
is left are ordinary bots in `/bots`. There is no "inside the team" view, no
object to keep in sync, no builder.

## Why

Two things we already have turned out to be the whole product, and neither is
reachable as a unit today.

- **A skill is the valuable part.** `venta-en-frio` — the cadence, the six
  questions, the anti-AI-template filter, what is never said — is judgement
  someone earned by selling. A bot can load it (spec 38) but nobody can hand
  it over with the team, sheet and schedule that make it work.
- **Bots, cron, connectors and handoffs are all in place.** What is missing
  between them is a package and two guarantees (approval, quotas).

A team is also how a CRM is replaced without building one. The store is a
spreadsheet (spec 42) and the interface is the chat. Nexus invents no entities:
no pipeline view, no stages, no filters. Every new team is then a folder, not a
new page — the test of the format is that a second team needs no new field.

## Shape

```
teams/<name>/                       install ─▶ bots + skills + sheet + routines
  team.yaml                                        (ordinary rows; the team is gone)
  skills/<skill>/SKILL.md
  sheet.columns.yaml
  README.md

needs: [messaging] ──▶ the user picks the channel at install time
                       whatsapp-web · telegram-web · simplifybot · gmail
```

## The team

A folder, not a file. A team that only names its skills hands over nothing: the
recipient gets three bots and none of the criteria. Skills travel inside.

```yaml
name: Ventas
tagline: Encuentra clientes, les escribe y te dice qué pasó
needs:
  channels: [messaging]
  apps: [google-sheets]
  optional: [brave-search]

store:
  kind: sheet
  name: "Ventas — {workspace}"
  tabs:
    - name: Leads
      columns: [empresa, contacto, telefono, email, fuente, ciudad, estado, ultimo_toque]
    - name: Toques
      columns: [fecha, lead, canal, toque_n, que_se_envio, respuesta]

bots:
  - name: Lucía
    kind: computer
    role: Busca clientes potenciales
    skills: [lead-research]
    sources: [maps]
    instructions: |
      Guardas leads en Leads sin duplicar: antes de escribir una fila busca el
      nombre y el teléfono. Si no hay email lo dejas vacío. Nunca inventas
      datos de contacto.
    routines:
      - cron: "0 9 * * 1-5"
        prompt: "Busca leads nuevos del perfil del documento Perfil ICP."

  - name: Mateo
    kind: computer
    role: Escribe a los prospectos
    skills: [venta-en-frio]
    channel: messaging
    reviewer: Ana
    instructions: |
      Preparas los toques del día para que los apruebe quien vende. No envías
      nada por tu cuenta. Antes de redactar lees los toques anteriores de ese
      prospecto en Toques y su conversación en el canal.
    routines:
      - cron: "0 8 * * 1-5"
        prompt: "Mira quién respondió, actualiza Leads y prepara los toques de hoy."

  - name: Ana
    kind: assistant
    role: Revisa que los mensajes suenen a persona
    skills: [editor-anti-ia]
    instructions: |
      No sabes qué se vende ni te interesa cerrar. Juzgas solo el tono.

  - name: Sara
    kind: assistant
    role: Te ayuda a vender tú
    skills: [venta-en-frio]
    instructions: |
      Respondes lo que te pregunte quien vende: qué contestarle a un prospecto,
      si un mensaje suyo suena a plantilla, cómo va el pipeline, con qué llegar
      a una llamada. No le escribes a nadie: el canal no es tuyo.

first_tasks:
  - "Busca 20 colegios privados en Medellín"
  - "¿Quién me respondió esta semana?"
  - "Prepárame los toques de hoy"
```

There are no nodes, edges or conditions. A team says who, where and when; a
skill says how. Anything that needs real logic is a skill, which we already
know how to install and carry.

**Two kinds of bot.** `kind: computer` (the default) is spec 31's bot: its own
container, a browser, a channel — it does the work. `kind: assistant` is what
spec 39 made Nexus: no Docker, answers at once, no computer to wake. A team
needs both, and the assistants are the ones used hourly: the salesperson asks
what to reply to a prospect who asked the price, has their own draft checked
against the anti-AI filter, or gets five lines before a call. An assistant has
no channel, so it hands text over for the person to send — which is the same
guarantee as the approval card, reached from the other side.

Pricing them apart matters: an assistant costs a Claude call, a bot costs a
container. A team that makes everything a bot with a computer is expensive for
nothing.

**Ana exists for a reason.** The anti-AI filter is section 4 of
`venta-en-frio`, and the bot that wrote the message is the worst judge of
whether it sounds written by a model — it is grading its own accent. Handoffs
between bots already work (`handoff` → `deliverHandoffs`, spec 31), so the
reviewer is a teammate holding only the filter, with no stake in closing.

## The order they work in

`chain: [Explorador, Redactor, Revisor, Enviador]` — optional, for a team where
each bot needs what the one before leaves (D-130). With each message, a bot of
the chain is reminded who comes next and sends them a handoff when it leaves
work ready; the team's chat starts the chain at its first bot instead of writing
to all of them. Set it in `TEAM.md`, by asking the team's chat, or with
`PATCH /api/teams/:id`; the detail sheet shows it. `lib/bot-chain.ts`.

## Grouping is derived, and invisible until it earns its place

A team is the only thing that groups bots: `Bot.teamId`, written at install or
capture, and `/bots` reads it. Nobody creates, names, fills or empties a group,
and there is no group to delete when a team is done — the bots are deleted.

So the inbox groups **only when there are at least two groups to show**:

| In the workspace | The inbox |
|---|---|
| no team at all | one flat list, exactly as today — no headings, nothing new on screen |
| one team, and every bot in it | flat too: a heading over the whole list says nothing |
| two teams, or one team plus bots outside it | headings appear, one per team |

Bots outside every team get no heading of their own — "Sin team" is a label for
an absence. They sit at the top, above the first team, separated by a rule.

The counts in a workspace change daily, so the rule is on the number of groups,
not on the number of bots: a list must not reorder itself because a fifth bot
was created. And someone who never installs a team never meets the concept.

## Seeing a team

"Where do I see the team?" is two questions, and answering it as one brings back
the entity this spec removed.

**What is running** is seen and changed where it lives: the bot in its panel
(spec 31 already edits name, job, instructions, model, sleep-after), the rows
in the spreadsheet, the routine on the bot that runs it. There is no team to
open, because the team was planted and is gone. Anything else would mean two
places holding the same setting, and then a rule for which one wins.

**What they share** does need somewhere: the channel, the spreadsheet, the
quotas, the breaker, who approves. Spread across three bot panels, nobody finds
it. So the panel's "viene del team Ventas" chip opens a **detail sheet** — a
dialog, not a section:

- It reads the current state: which bots carry that `teamId`, which spreadsheet,
  which channel, the counters, the routines, whether approval can be turned off
  (on a channel with the user's own number, it cannot).
- **It owns almost nothing.** The channel is saved in its connector, the routine
  on its bot, the counter in `BudgetUsage`. Remove the sheet and none of it is
  lost. Like the grouping, it is derived, and it exists only when a team does.
- **The exception is the numbers that live nowhere else**, and those it edits:
  the quota, the cadence (how many touches, how many a day, between which
  hours) and the breaker's threshold. They are in `BotTeam.def` and in no other
  row, so editing them here creates no second copy of anything — which is the
  rule that kept everything else out. A job, an instruction or a routine is
  edited on the bot, which the names in the sheet open.
- `PATCH /api/teams/:id` is the gate for that, and it refuses by the same logic
  the UI shows: the breaker has a floor (`BREAKER_MIN_MESSAGES`) because a team
  with no breaker is one whose owner finds out at the ban, and `approval` is not
  an editable field at all — a bot asking for it gets a 400, not a dialog.
- A change lands on the team as it runs now; the `TEAM.md` it came from is never
  rewritten. It may be someone else's file, and it may not be on this machine.

**Undoing a team is two different things**, and the sheet offers both rather
than picking for you. Deleting the team alone drops the grouping and leaves its
bots as ordinary teammates — the default, because a bot that has been signed
into a channel is worth more than the box around it. `?bots=delete` takes them
too, through the same teardown a single delete uses (computer stopped, files and
browser profile gone, the project along if it was the last chat of one), which
is what somebody who installed a team to try it actually means. The chat that
looks after the team is a member, so it goes with that second one: a chat whose
whole subject has just been deleted is not worth keeping.

**The YAML is a photo, never an editor.** Reading it answers "what did I
install"; editing it in place would force a decision about the bots already
created — re-apply, diff, merge — which is the swamp. The loop is: change the
bots (and, for what they share, the sheet), and when it works, export again:
Export captures what is running, edits included.

## Channels

**A browser channel is a sign-in, not a connector.** WhatsApp Web and Telegram
Web are not configured in Settings: the bot opens `web.whatsapp.com` in its own
Chromium and the user scans the QR with their phone, which links that phone to
THAT browser. Three things follow, and each is enforced rather than written
down:

- **The session cannot travel, and a switch would not change that.**
  `shared-cookies.ts` shares sign-ins between bots by copying cookies, and a
  WhatsApp Web session is not in cookies: it is in IndexedDB, with its keys
  behind the CryptoKey API. Copying grants no access — the second browser still
  shows the QR — and only leaves `whatsapp.com` cookies in a Chromium that never
  linked a phone, so the channels declare `hosts` and the store excludes them.
  Sharing one for real means linking a second device: a scan, not a copy.
- **One bot carries it.** Whoever the definition gave the channel to is where
  the phone is linked. The detail sheet names them ("Lo lleva Mateo") and links
  to their screen, because "where do I sign in?" has a bot as its answer, not a
  settings page. Installing a team whose channel is held by two bots says so:
  it means two scans and two linked devices.
- **The bot never signs in by itself.** Its brief says: if a QR or a
  linked-devices screen appears, STOP and ask the user to scan it — never type
  their number into a login form, never ask them for a code.

The page the bot opens is `channel.url`, read from the catalog. It was a ternary
on the channel id once, which meant any third browser channel would have sent
the bot to WhatsApp.


A team never names WhatsApp. It asks for `messaging` and the user picks what
fulfils it. Every channel is the same five operations:

| Operation | What it does |
|---|---|
| `find(contact)` | who this is, verified against the organisation |
| `history(contact)` | what has already been said — `venta-en-frio` demands it before drafting |
| `propose(contact, text)` | leaves a send ready for a person to approve |
| `send(approved)` | it goes out |
| `inbox()` | who answered since last time |

**If a channel needs a sixth operation it is not a channel.** ElevenLabs calls
(D-123) do not fit here and must not be bent into it.

Differences between channels are declared, never branched on in a team:

```yaml
# whatsapp-web      (browser, spec 31's Chromium, the user's own number)
free_text: always
cold_open: yes
identity: own_number
risk: number_ban            # bans come from reports, not from volume
history: full

# simplifybot       (D-122, WhatsApp Business API)
free_text: after_reply      # outside the 24h window, approved templates only
cold_open: template_only
identity: business_account
history: api

# telegram-web      (browser, the user's own account)
free_text: always
cold_open: limited          # the recipient's privacy settings decide
identity: own_account
history: full

# gmail             (spec 34)
free_text: always
cold_open: yes
identity: own_mailbox
history: threads
```

The bot reads the capabilities and adapts, with the skill's judgement rather
than code: where the first touch must be an approved template, it is the
shortest and least brochure-like one, and the value waits for the second
touch, when the conversation is open and free text is allowed. The same team
then runs on whichever channel the company already uses and accepts the risk
of.

**A browser channel is one bot at a time.** Bots share browser sign-ins
(spec 31), so two bots in WhatsApp Web collide in the same chat. A lock per
channel session, not per bot.

## Approval

Section 7 of `venta-en-frio` is the rule the whole team depends on: *"Un sí
explícito para cada envío. Un plan acordado no autoriza enviar."* As an
instruction it is a suggestion — a model that is doing well sends anyway. So
the bot cannot send:

- `propose` is the pattern `bot-mail.ts` already implements for mail: the bot
  ends its reply with a fenced block, the chat renders it as an editable card
  with Discard and Send, and Send queues a run on the same bot carrying the
  final text, which it sends from the browser where it is signed in. Nexus
  holds no channel credentials, and a channel card is the same thing with the
  contact, the prospect, the touch number and what the previous touch said.
- **The approval cannot be a message.** `nexus-confirmations.ts` already makes
  this distinction for what costs money: the user's tap is an API call, not
  chat text the model could write for itself. A send goes through
  `requireConfirmation`, keyed to that exact text and contact, used up once.
- `approval: per_message` is the default for anything that reaches a real
  person. `approval: none` exists for what stays inside (searching, reporting)
  and is refused on a channel whose `identity` is the user's own.

### One approval, a dozen messages (D-126)

Per-message approval exists so the person *reads* each text, not so they tap
each one. Twelve full cards in a row cost twelve taps and three thousand pixels
of scrolling, and a design that demands twelve taps gets twelve taps without
reading — spending exactly what it was meant to buy. So two or more in one reply
come as one list, a row opens in place to edit, and one approval covers the set.

What keeps it a gate is that the set is **closed and was shown**: the call
carries those indexes and that text, refuses the whole batch if one address is
bad or one card was already handled, and cannot be replayed. The thing it must
never become is "send whatever this bot prepares" — that is not a batch, that is
turning the gate off, and `approval` is not an editable field.

And approving is not sending. Each message is written with its own turn and the
minute tick hands them over one at a time, so closing the tab does not stop what
was already agreed to, and a process that was down does not catch up in a burst.
The pace is the team's own: `pause_between_actions` when it declares one, else
the channel's `hours` divided by the batch, clamped so that neither "4-8s" nor
two messages in a four-hour window is taken literally. What does not fit in
today's window finishes in tomorrow's.

The warning the person approves names the three things that get a sender marked,
in order of weight: how alike the texts read (the strongest, and the pace does
nothing about it), bounces, and only then the pace. Saying "we'll wait between
them" alone would be telling them the weakest third of the truth.

Four more lines of that skill are guarantees too, not advice, and each one
costs the sale when it fails:

| The skill says | Why the instruction is not enough | Where it lives |
|---|---|---|
| read the whole conversation first | skipping it makes touch 2 repeat touch 1 | `send` requires the id of the last touch read |
| after an interruption, check what already went out | the computer is ephemeral; a restart mid-batch knows nothing | the touch is written to Toques *before* sending, then reconciled against `inbox()` on start |
| one touch per prospect per day, mornings | it is a quota | the counter below |
| four touches max; whoever answers leaves the cadence | still touching someone who already replied is the worst outcome | prospect state, cadence stopped by a detected reply |

## Quotas, and the breaker that matters

Same shape for every source and channel, enforced where it cannot be dodged:
**at the write, not at the read.** A bot with a browser can look at anything;
what it must not do is accumulate. Since the store is the sheet, the cap on new
rows per day is the control point, and the incentive to sweep disappears with
it.

```yaml
sources:
  - id: maps
    kind: browse
    prefer_if_available: places_api
    limits:
      new_rows_per_day: 60
      searches_per_hour: 10
      result_pages_per_search: 3
      pause_between_actions: 4-8s
      hours: "08:00-19:00 {tz}"
      on_challenge: stop_and_tell    # a captcha means stop, never retry
  - id: places_api
    kind: api
    needs: google-places-key
    limits:
      new_rows_per_day: 500

channels:
  - id: messaging
    limits:
      per_prospect_per_day: 1
      max_touches: 4
      hours: "08:00-12:00 {tz}"
    stop_if:
      replies_in_last: 15
      equals: 0
```

`stop_if` is the one that is not about volume. WhatsApp does not ban a number
for sending a lot; it bans it for being reported. A number 40 messages deep
with no reply is burning, and whoever sells should hear about it at 15, not at
40. The same breaker reads as a quality signal on any channel: nobody is
answering, so stop and say so.

Numbers are a starting point, visible on the team's card in plain words ("hasta
60 leads al día; con una key de Places API, hasta 500"), not in fine print.
The user raises them and owns that.

Enforcement is a tool in the MCP registry, which already refuses a tool that
declares no scope (`packages/mcp/src/registry.ts`): `budget_take(source, n)`
returns how many may be taken and records it. Nothing in the repo does quotas
today.

## Building a team from the chat

No templates page, no YAML editor, no catalogue to maintain. Spec 39 already
has this exact step — creating a project by talking to Nexus ends with
"¿quieres un desarrollador, un diseñador, un QA?", each answer becoming a bot
with its role and skills. A team is that step with other content:

> — Quiero vender mi app de colegios.
> — ¿Por dónde les escribes hoy? *(WhatsApp · Telegram · Correo)*
> — ¿Tienes una skill con tu forma de vender, o empezamos con la básica?
> — ¿Dónde guardamos los prospectos? *(hoja nueva · una que ya tengo)*
> — ¿Quién aprueba los envíos?

Then three bots, the sheet, the routines and the quotas, and the chat opens on
`first_tasks` as choice cards (spec 31) — the first interaction is real work,
not setup. A missing app does not block the install: the bot asks for it the
day it needs it.

YAML is the interchange format, never the interface.

### Where that conversation starts (D-127)

In the New bot dialog, under its two cards, one quiet line: *"Several of them,
working together? Build a team"*. No third card and no wizard — the dialog
already reads as "what am I starting", and a team is a sibling of what is in it.
The line creates a `kind: "nexus"` chat with `intent: "team"`, and
`startNexusChat` queues `renderTeamIntro` as the hidden first turn instead of
`renderNexusIntro`. The channel is asked first, because it is the thing that
does not transfer between companies; each question is a ```choices``` card.

Nexus writes the file itself with `nexux_install_team` (scope `teams:write`),
which takes the `TEAM.md` **as text** and its skills, never a path: a tool that
takes a path invites the model to go reading the disk for one. `dryRun` first is
in the prompt, and that summary is what the person says yes to. The install is
the same `installTeam` the folder route calls — one writer, the same gates.

## Importing somebody else's: the folder, read before it is written

`POST /api/teams/install` with `dryRun` answers what a folder would write, and
Settings → Backup & migration offers it, beside config import — it is a folder a
person handed you, not the way you make your own (D-127). What the dialog shows
is the whole point:
how many bots and which of them need a computer, whose criteria travel with
them, the store's title as it will read, what will run on a schedule and what it
may spend — before anything is written. Installing someone else's team is
adopting their way of working; reading their YAML is no way to find that out.

The channel is picked here, not in the file (`needs.channels`), and picking a
browser one says what it commits you to: the session lives in one bot's Chromium
and you scan the code on its screen. The folder is a path on this machine, typed
or pasted: a browser cannot hand a server a folder, and the file picker that
could is the native app's. That path field is why this is the import door and not
the front door — nobody should have to author the transport format to get a team.

## Saving and sharing a team

The mirror of "Save as seed" (spec 29): **Guardar como team** reads a
workspace's bots, their skills, routines, store columns and channel, writes the
folder, and shows it for the user to strip anything private before it leaves.
Good teams come from companies that already sold with them.

Distribution is what we have: config export/import (spec 18) for a local
hand-off, a repo with a `teams/` folder, or a registry like skills.sh for
skills. A team names the skills it carries, so installing it installs them.

## Where (proposed)

- `apps/web/src/lib/teams.ts` — pure: parse and validate `team.yaml`, write one back.
- `apps/web/src/services/teams.ts` — install (bots, skills, routines, sheet) and capture.
- `apps/web/src/lib/channels.ts` — the five operations, the capability table.
- `apps/web/src/services/channel-*.ts` — one per channel; `channel-simplifybot.ts` wraps D-122, `channel-whatsapp-web.ts` and `channel-telegram-web.ts` drive the bot's Chromium, `channel-gmail.ts` reuses spec 34.
- `apps/web/src/services/budget.ts` + `packages/mcp/src/tools/budget.ts` — quotas and the breaker.
- `packages/sandbox/src/bot-channel.ts` — the channel MCP server in the computer, like `bot-sheets.ts`.
- `apps/web/src/lib/bot-mail.ts` + `components/bots/bot-mail-card.tsx` — the fence-and-card pattern to generalise; `components/bots/bot-mail-batch.tsx` + `lib/bot-pace.ts` for one approval over several (D-126); `lib/nexus-confirmations.ts` for the tap that approves.
- `apps/web/src/app/api/bots/[botId]/channel/route.ts` — the bots' relay.
- `apps/web/src/lib/nexus-assistant.ts` (`renderTeamIntro`) + `components/bots/new-bot-dialog.tsx` — the conversational door (D-127); `packages/mcp/src/tools/teams.ts` is the tool it installs with, `components/bots/team-install-dialog.tsx` the import one.
- `teams/ventas-colegios/` — the first team, captured from a real one.

## Phases

1. **Channel + approval.** The five operations, one channel, the approval card
   — which is `bot-mail.ts`'s fence and card widened past mail, plus
   `requireConfirmation` on the send. With these two, `venta-en-frio` runs as
   written. This is most of the value, and little of it is new code.
2. **Quotas and the breaker.**
3. **Install a team** from a folder, and the sheet from `store`.
4. **Capture a team** from a workspace, and sharing.

## Not done / open

- **Which channel opens the first touch is the user's call, not ours.** The
  measurement behind `venta-en-frio` (7 replies out of 9) comes from WhatsApp
  Web with a personal number and messages typed by hand. It does not transfer
  to Business templates: the prospect sees a business account and the rate is
  another one. A team built on that number must say which channel it was
  measured on, and re-measure when the channel changes.
- Maps' terms forbid automated extraction whatever the volume. Low volume does
  not make it allowed; it makes it indistinguishable from normal use and
  harmless to anyone. The quotas keep it there and `on_challenge: stop_and_tell`
  is the line: the system asking you to stop is respected.
- ~~The touch cards still draw one card per message.~~ Done (D-133): two or
  more touches in a reply are one list with one approval, paced like email.
- A routine that failed at 9am on a Tuesday is invisible today. A team that
  replaces a CRM needs a broken routine to show in `/bots` ("Lucía no pudo con
  lo de ayer").
- ~~A team is frozen at the bots it was installed with.~~ Done (D-136): any bot
  moves in, to another team or out, from its settings or the team's sheet; a
  project's chat can be a member.
- No team versioning or updates: installing twice is two teams. Probably right
  for now, since what is installed is ordinary bots the user then edits.
- Telegram Web's `cold_open: limited` is not verified against real privacy
  settings.
