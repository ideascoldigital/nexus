-- Work sets (spec 43): a team, a channel, a store and what runs on a schedule,
-- installed from one SET.md. What the bots share lives here; everything a bot
-- owns stays on the bot, and the inbox's grouping is derived from Bot.setId.
CREATE TABLE "BotSet" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL DEFAULT 'ws-default',
    "name" TEXT NOT NULL,
    "tagline" TEXT NOT NULL DEFAULT '',
    "slug" TEXT NOT NULL,
    "channelId" TEXT,
    "sheetId" TEXT,
    "def" JSONB NOT NULL,
    "measuredOn" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BotSet_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "BotSet_workspaceId_idx" ON "BotSet"("workspaceId");

-- A spent quota, counted at the write and not at the read: one row per key and
-- local day. The key is budgetKey() — "set:<id>:maps", "bot:<id>:messaging".
CREATE TABLE "BudgetUsage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "used" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "BudgetUsage_key_day_key" ON "BudgetUsage"("key", "day");
CREATE INDEX "BudgetUsage_day_idx" ON "BudgetUsage"("day");

-- Bot.setId: the only thing that groups bots. Null for every bot made by hand.
ALTER TABLE "Bot" ADD COLUMN "setId" TEXT REFERENCES "BotSet" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Bot_setId_idx" ON "Bot"("setId");

-- BotRun.touchState: what the user did with each touch card, like mailState.
ALTER TABLE "BotRun" ADD COLUMN "touchState" TEXT;
