# 44 — A project's conversations: several at once, each with a clean memory and its own place to work

**Status:** phases 1–3 built · 2026-12-19 · mock: `project-threads-mock.html` (not in the repo)

## Goal

A project's chat (spec 39) is one conversation. Every task lands in the same
history, so the second task starts with the memory of the first, and two tasks
cannot run at once. "Clear the memory" (spec 37) resets everything, the history
you still wanted included. This is what keeps people from using a project's
chat more.

A project gets **several conversations**, the way T3 Code has threads. Each one
has a clean memory, runs in parallel with the others, and works in a place you
can choose: this Mac, a sandbox, another machine, a computer with a screen, or
the cloud. A conversation you finish is marked done and gets out of the way.
None of this adds a new section to the app. The project stays one row in the
bots list; its conversations are in the chat's **Conversations** button.

Scope: project chats only (`kind: "nexus"` with a `projectId`). Bots with a
computer keep one conversation, because their single screen holds the user's
sign-ins and two conversations would fight over the mouse. Assistants and team
chats keep one conversation too. The list pattern below (dots, done, groups)
is written so that it fits them unchanged if that ever changes.

## What the user sees

### The list

- A project is one row in the inbox, like any bot, and never unfolds: the
  inbox lists bots, not conversations. Its preview line is a summary ("1
  working · 2 waiting for you"), with the blue dot when something needs
  attention. Clicking it opens the chat.
- The conversations are in **Conversations**, a button beside *Details* in
  the chat's header (just the icon on a phone). It carries the blue dot when
  another conversation needs you. It opens a panel with the list below: at
  most ten rows before it scrolls, with *New conversation* fixed under it.
  Picking a conversation closes the panel.
- Each conversation shows one dot: **working** (blue, pulsing), **waiting for
  you** (amber: it ended asking something, `needsInput`, and you have not read
  it yet), **finished, unread** (green), or **quiet**. A question you have
  read stops calling you; it still keeps the conversation out of ✓✓.
- Nothing notifies you about the chat you have open, and in a project the
  conversation open in it: not the bell, not the system, not a call or a
  WhatsApp message while the window is in front of you.
- Within a group the order is attention first (waiting, finished, working,
  quiet), then most recent. It is never by creation date.
- On hover, a conversation shows **✓** (done) and **⋯** (rename, copy its
  link, move to a group, delete). Under the list are **＋** (new conversation)
  and **✓✓** (mark every finished-and-read one as done).
- **Groups** are named per project ("Release 1.2", "Bugs"). They are collapsible
  headings in the list, folded per device (`localStorage`). Conversations with no group come first.
- **Done** is a group of its own at the bottom, folded by default. Marking one
  done shows a toast with *Undo*. Writing in a done conversation reopens it.

### A conversation

- The title pill reads `Schools-project / Llave SSH de omarchy`. Switching
  conversations is the Conversations button's job.
- A new conversation starts with the existing "New conversation · clean memory"
  line, then an empty chat. **It asks nothing.** It works in the project's
  default place.
- Next to "Default" (the model) in the composer is the **place chip**:
  `▣ omarchy ▾`. It is grey while the conversation is still empty. Its menu
  lists the places with one line each, a ✓ on the current one, "· default" on
  the project's default, and *Use it for new conversations* at the end, which
  makes the current place the default. A place that cannot be used right now
  stays in the list, disabled, with why ("needs a key", "not answering").
- **Details** belongs to the conversation: its place (with the same menu), the
  link to its running app, the Run buttons for `dev` / `start` and the rest, and
  either *Open in VS Code* (this Mac) or *Show the screen* (computer place).
  Below that come the branch (small, grey), Tasks and *Project settings*.
- In the computer place the header gets the orange **Screen** button, the same
  one a bot with a computer has.

### Simplicity rules

Whatever has an obvious answer is decided by Nexus, and only what really
depends on the user is asked. Concretely:

- The branch is never asked for (see *Branches*).
- The port is never asked for (see *Ports*).
- A new conversation never asks where it works. The place chip is there if the
  user wants to change it.
- Place names are short: **This Mac**, **Sandbox**, **<endpoint name>**,
  **With screen**, **Civo**, **AWS**. A cost is shown only on places that cost
  money.

## Places

A place is where the conversation's code lives, where its commands run and
where its app is served. Every place is built from something that already
exists:

| Place | Built from | Where Claude runs |
|---|---|---|
| `host` — This Mac | the project's checkout, or a git worktree (see *Branches*) | on the host, as today (spec 39, D-106/D-107) |
| `sandbox` — Sandbox / `<endpoint>` | a `local` `Sandbox` (spec 13/26), on this machine or on a `DockerEndpoint` | inside the sandbox (`runClaudeTask`, the sanctioned exception) |
| `computer` — With screen | a `local` `Sandbox` launched with spec 23's browser session (Xvfb, Chromium, noVNC) whatever the project's settings say | inside the sandbox, driving the Chromium the user watches over CDP |
| `civo`, `aws` — Civo, AWS | a `Sandbox` on that provider, with the project's region and size | inside the sandbox |

A place is `(kind, dockerEndpointId?)`. The clouds are two kinds rather than
one `cloud` that reads the provider from `SandboxConfig`: the chip names the
cloud, and choosing one must not change the project's sandbox settings. `sandbox` and `computer` can run on any
`DockerEndpoint`. The chip shows the endpoint's name ("omarchy") rather than
"Sandbox" when the place is not on this machine. Sandboxes a conversation
creates are `dedicated: true` (no PR pipeline, never auto-destroyed) and belong
to that conversation alone.

### The project's default place

- `Project.conversationPlace` + `Project.conversationEndpointId`. The default is
  `host`, which is what every project does today.
- It is chosen once, when the project is created, **without a question of its
  own**: the creation chat already asks how to run the project (step 5), and
  that answer is the default. The chat saves it with
  `nexux_set_conversation_place` ("Run it on this Mac" or "Just work on the
  files" → `host`, Docker → `sandbox`, an endpoint → `sandbox` on it, Civo,
  AWS) and says in one line that the chip changes it.
- It is changed from *Use it for new conversations* in the place menu. There is
  no separate setting: the bots screen has no project settings page, and the
  sandbox drawer is about sandboxes. Changing it never moves existing
  conversations.
- A cloud default launches a paid machine on each new conversation's first
  message, with no confirmation card: the user chose that place, and the menu
  marks it "costs money". Done destroys it.

### Moving a conversation

Changing a conversation's place keeps what was said and moves its work:

1. Nexus never commits or pushes for it: pushing is the user's call. Leaving
   this Mac is refused while its worktree has uncommitted changes or commits
   only its branch has ("Ask it to commit and push them first"). A
   conversation that works in the checkout itself leaves the checkout as it
   is: that work is the user's folder.
2. The old place is released (worktree removed, sandbox destroyed) and the
   conversation's memory is cleared.
3. The next message starts a new session in the new place with a recap of the
   latest messages (`withRecap`). In a sandbox it also gets its branch note:
   switch to `nexus/<slug>` (create it from the current branch if it is not
   there), commit there, and push before finishing a reply that changed code,
   because Done destroys the sandbox and only the pushed branch survives.
4. A line in the chat says what happened ("Moved from This Mac to omarchy").

Moving is refused while a message is queued or running: the chip is disabled
with "It moves when it finishes".

### Branches

- Every conversation has a branch of its own, `nexus/<slug-of-title>`, created
  from the base branch on its first message. The branch is what makes parallel
  conversations safe, and it is what survives when the conversation is done.
- `host`: the first open conversation works in the checkout itself, on whatever
  branch it is on. **Nexus never switches the user's branch**: the checkout is
  also where the user works by hand. Any other open conversation gets a git
  worktree of its own, on `nexus/<slug>-<id tail>`, under
  `<dataDir>/worktrees/<botId>/<conversationId>`. That folder is outside the repo,
  so the checkout's `git status` stays clean. A conversation that worked in the
  checkout keeps it. Once it is done, the next conversation that needs a place
  takes the checkout. The decision is made one chat at a time, so two first
  messages cannot both take the checkout. A folder that is not a git repository
  has no worktrees: every conversation works there.
- A worktree conversation is told where it is (its branch, that dependencies are
  not shared, its port) in its system prompt.
- In a sandbox or a computer the repo is cloned on the base branch, as every
  sandbox is, and the conversation is told to switch to its own branch (see
  *Moving a conversation*, step 3).
- The branch appears only in Details. Pull requests opened from a conversation
  are linked to it, and they show in Details and in the project's PR list.

### Ports

Each conversation on `host` gets a free port from a project range (base
`3000`, the first free one). Run passes it to the scripts as `PORT` and keeps
it while the conversation is open. Sandboxes and computers have their own
network and keep the scripts' own ports. The link in Details is
`localhost:<port>`, `<endpoint>:<port>`, the sandbox's `previewUrl`, or "on the
screen".

## Done

Marking a conversation done (`settledAt`):

- stops its processes, removes its worktree when it is clean (and keeps it when
  it is not, with a note in Details), and destroys its sandbox or stops its
  computer. Done never leaves something running that costs money or memory;
- keeps its branch, its PRs and its whole history;
- moves it to **Done**. Writing in it again, or *Reopen*, clears `settledAt` and
  brings its place back up on the next message.

**✓✓** on the project marks done every conversation that is finished and read.
A conversation that is working or waiting for you is never marked done in bulk.

## Data

```prisma
model BotConversation {
  id               String    @id @default(cuid())
  botId            String
  title            String?   // from the first message, editable; null = untitled (a migrated chat)
  groupName        String?   // per-bot grouping; groups are the distinct names
  place            String    @default("host") // host | sandbox | civo | aws (+ computer, phase 3)
  dockerEndpointId String?   // sandbox / computer on another machine
  sandboxId        String?   // the dedicated Sandbox, for sandbox and cloud
  computerSessionId String?  // the BotSession with the screen, for computer
  branch           String?   // nexus/<slug>, created on the first message
  worktreePath     String?   // host only, when it is not the checkout itself
  port             Int?      // host only
  claudeSessionId  String?   // --resume target, per conversation
  systemPromptHash String?
  settledAt        DateTime?
  lastReadAt       DateTime? // drives "finished, unread"
  createdAt        DateTime  @default(now())
  lastActivityAt   DateTime  @default(now())

  bot  Bot      @relation(fields: [botId], references: [id], onDelete: Cascade)
  runs BotRun[]

  @@index([botId])
}
```

- It is called `BotConversation`, not `BotThread`, because "threads" already
  names a teammate's replies hanging under a message (`BotThreadReply`).
- `place`, `dockerEndpointId` and `sandboxId` came with phase 2
  (`20261219010000_conversation_places`, plain `ADD COLUMN`s). `computerSessionId`
  comes with phase 3.
- `BotRun.conversationId String?`. Runs of a project chat always have one. Other
  bots keep `null`.
- `claudeSessionId` moves from the host `BotSession` to the conversation for project
  chats. The host session (`HOST_SESSION`, status `host`) stays as the carrier
  `BotRun.sessionId` requires. Making each conversation a `BotSession` was considered
  and rejected: a session is one lifetime of a computer, and a conversation
  outlives many of them.
- `Project.conversationPlace String @default("host")` and
  `Project.conversationEndpointId String?` (SET NULL: a removed endpoint falls
  back to this machine, as `SandboxConfig.dockerEndpointId` does).
- **Migration** (`20261219000000_bot_conversations`): every existing project
  chat gets one untitled conversation ("First conversation"), working in the
  checkout. Its `claudeSessionId` is copied from the host session, its runs are
  backfilled, and nothing is left unread. Nothing changes for the user except
  the new ▸ on the row. A "New project" chat that creates its project adopts its
  messages into a first conversation the same way (`adoptConversation`).
- A title comes from the conversation's first visible message and from no later
  one: an adopted or migrated conversation stays "First conversation" until it
  is renamed by hand (D-139).

## Running in parallel

Today `kick(botId)` runs a bot's queue one prompt at a time. For project chats
the queue becomes **per conversation**: each one runs its own messages in order,
and different conversations run at the same time. The cap is one Claude process per
conversation and 3 per chat (`MAX_PARALLEL`). Over the cap, a message waits
with "Waiting for another conversation to finish". Stop, queued prompts and
`needsInput` work as today, per conversation.

## Other ways in

- **Bot calls and handoffs (spec 31/43)** addressed to a project chat open a new
  conversation in the project's default place, in a group named after the
  caller. A reply goes back to the caller's chat as today. A follow-up from the
  same caller about the same piece of work goes to the conversation that call
  opened (it is matched by its handoff id), not to a new one.
- **A conversation's link.** *Copy link* (⋯) gives
  `nexus://chat/<bot>/<conversation>` (`nexus://chat/<bot>` for a whole chat).
  It carries no host or port — the desktop app binds a new port each launch —
  and a browser has nothing to open, so nobody is tempted to try. In a chat it
  shows as a chip with the names it points to ("Dev · Login", `ChatLink`), and
  clicked it opens that conversation in the same window. Pasted into any chat,
  the message gets a note on how to write to it, and a handoff with the link in
  `"to"` lands in that conversation (`parseBotLink`, `deliverHandoffs`) — from
  another bot, or from another conversation of the same project, never from
  itself. Links copied before, `<origin>/bots?bot=<id>&conversation=<id>`, still
  work and show the same way, by their path and ids alone. An answer asked for
  with `"reply": true` goes back to the conversation that asked, from a
  computer bot too.
- **Routines** on a project chat run in a new conversation each time, marked
  done automatically when they finish without asking anything. That keeps a
  nightly routine from piling up history.
- **"Continue in a new one"** (⋯ menu) opens a new conversation that starts from
  a short summary of this one (the same `/compact` summary, not the history),
  in the same place and on the same branch.
- **Clear the memory** (spec 37) is no longer offered on project chats: a new
  conversation does the same thing and keeps the old one readable.

## API

- `GET /api/bots` gives each project chat its `conversations` (open ones in
  attention order, then the latest 20 done), so the inbox needs no extra request.
- `GET /api/bots/:botId/conversations` returns the same list for one chat.
- `POST /api/bots/:botId/conversations` takes `{ title?, groupName? }`. A new
  one works in the project's default place. `fromConversationId` comes with
  "Continue in a new one" (phase 4).
- `GET /api/bots/:botId/places` lists the places (`options`, each with `paid`
  and `unavailable`) and the project's `default`. `PATCH` with `{ default }`
  changes it.
- `PATCH /api/bots/:botId/conversations/:id` takes `{ title?, groupName?,
  settled?, read?, place? }`. It answers with `worktreeKept` when marking done
  left a dirty worktree in place, and `moved` when it changed place. A refused
  move answers 409 with the reason.
- `DELETE /api/bots/:botId/conversations/:id` cancels its runs, deletes it with
  its messages, and removes its worktree when clean. The branch stays.
- `POST /api/bots/:botId/conversations/settle-finished` is the ✓✓ action.
- `GET /api/bots/:botId/runs?conversation=<id>` shows one conversation. Without
  the parameter it shows the open one used last. `POST` takes `conversationId`.
  A message that names no conversation (a confirmation, a launched sandbox
  reporting back) goes to the open one used last. Mail and touch follow-ups go
  to their run's conversation, and a teammate's answer goes to the conversation
  that asked.
- The Nexus MCP gets `nexux_list_conversations` / `nexux_open_conversation`, so the Nexus
  chat can answer "what is Schools working on?" and start a conversation there.

## Phases

1. **Conversations on this Mac** (built). `BotConversation`, the migration, the
   per-conversation queue (3 at a time per chat), the list (unfold, dots,
   attention order), the title pill and its switcher, done / Done group / ✓✓,
   groups, worktrees and ports. The ⋯ "start over" menu is gone from project
   chats: a new conversation replaces "Clear the memory". This alone removes the
   blocker.
2. **Places** (built). The place chip and menu, `sandbox` (this machine and
   endpoints), `civo` and `aws`, moving between places, the project default
   from the creation chat and the chip. A sandbox conversation's message runs
   through the sandbox's dev console (`enqueueDevPrompt`: the sanctioned
   headless Claude, inside the sandbox), and the answer comes back as the
   run's result; its memory is the sandbox's `devSessionId`. Not yet: the
   Details panel per conversation (link to its app, Run buttons), and
   teammate messages (`@Name`) written from a sandbox conversation.
3. **With screen** (built). The `computer` place is a sandbox with a desktop,
   not a bot computer (`BotSession`): a bot computer is one per bot and holds
   the team's sign-ins, while a conversation's screen is about its own app,
   which already lives in its sandbox. `launchSandbox` takes
   `{ browserSession: true }` and installs the browser session whatever the
   project's settings say (a retried setup keeps it). Once the sandbox is up,
   Nexus starts its Chromium, and every new session is told to drive that
   one (`agent-browser --cdp 9222`), never a separate headless browser. The
   orange **Screen** button in the header opens Details on Preview, on the
   conversation's sandbox: the panel follows the open conversation's sandbox
   rather than the project's newest. It runs on this machine only for now.
4. **Other ways in.** Calls, handoffs and routines open conversations, "continue
   in a new one", the MCP tools, the mobile app (spec 33).

## Open

- **Carrying the Claude session between machines.** The session file is in the
  config dir of wherever Claude ran. Copying it into a sandbox is cheap.
  Copying it out of a destroyed one is not possible, so the recap path has to
  be good enough on its own.
- **Base branch.** The conversation branches from `SandboxConfig.branch` or the
  repo's default. Should a conversation be able to start from another
  conversation's branch (stacked work)? Not in phase 1.
- **Multi-repo projects.** One branch name across all the repos the
  conversation touches, created lazily on the first edit in each repo.
- **How many open conversations are too many.** No limit at first. Watch it
  before adding archiving beyond Done.
